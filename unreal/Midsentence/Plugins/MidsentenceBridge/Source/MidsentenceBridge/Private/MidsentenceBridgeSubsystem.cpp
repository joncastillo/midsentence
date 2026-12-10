#include "MidsentenceBridgeSubsystem.h"

#include "Common/TcpListener.h"
#include "Dom/JsonObject.h"
#include "DynamicRHI.h"
#include "HAL/Runnable.h"
#include "HAL/RunnableThread.h"
#include "Interfaces/IPv4/IPv4Endpoint.h"
#include "InterviewerVoiceComponent.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "Modules/ModuleManager.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "Sockets.h"

DEFINE_LOG_CATEGORY_STATIC(LogMidsentenceBridge, Log, All);
IMPLEMENT_MODULE(FDefaultModuleImpl, MidsentenceBridge);

namespace
{
	const int32 MaxFrameBytes = 4 * 1024 * 1024;
	const int32 AudioHeaderBytes = 16;
}

/** One backend connection: a thread that reads frames into a queue, and a locked writer. */
class UMidsentenceBridgeSubsystem::FConnection : public FRunnable
{
public:
	explicit FConnection(FSocket* InSocket) : Socket(InSocket)
	{
		Socket->SetNoDelay(true);   // small frames must not wait for Nagle; barge-in latency depends on it
		Thread.Reset(FRunnableThread::Create(this, TEXT("MidsentenceBridgeRecv")));
	}

	virtual ~FConnection() override
	{
		bStop = true;
		if (Thread)
		{
			Thread->Kill(true);
		}
		if (Socket)
		{
			Socket->Close();
			ISocketSubsystem::Get(PLATFORM_SOCKETSUBSYSTEM)->DestroySocket(Socket);
		}
	}

	virtual uint32 Run() override
	{
		while (!bStop)
		{
			uint8 Header[5];
			if (!ReceiveAll(Header, 5))
			{
				break;
			}
			const uint32 Length = Header[0] | (Header[1] << 8) | (Header[2] << 16) | (static_cast<uint32>(Header[3]) << 24);
			if (Length > static_cast<uint32>(MaxFrameBytes))
			{
				UE_LOG(LogMidsentenceBridge, Error, TEXT("Frame of %u bytes refused; closing connection"), Length);
				break;
			}
			FFrame Frame;
			Frame.Type = Header[4];
			Frame.Payload.SetNumUninitialized(Length);
			if (Length > 0 && !ReceiveAll(Frame.Payload.GetData(), Length))
			{
				break;
			}
			Frame.ReceivedAt = FPlatformTime::Seconds();
			Inbox.Enqueue(MoveTemp(Frame));
		}
		bClosed = true;
		return 0;
	}

	virtual void Stop() override { bStop = true; }

	void Send(uint8 Type, const uint8* Data, int32 Length)
	{
		FScopeLock Lock(&SendLock);
		if (bClosed)
		{
			return;
		}
		TArray<uint8> Out;
		Out.SetNumUninitialized(5 + Length);
		Out[0] = Length & 0xFF;
		Out[1] = (Length >> 8) & 0xFF;
		Out[2] = (Length >> 16) & 0xFF;
		Out[3] = (Length >> 24) & 0xFF;
		Out[4] = Type;
		FMemory::Memcpy(Out.GetData() + 5, Data, Length);
		int32 Offset = 0;
		while (Offset < Out.Num())
		{
			int32 Sent = 0;
			if (!Socket->Send(Out.GetData() + Offset, Out.Num() - Offset, Sent) || Sent <= 0)
			{
				bClosed = true;
				return;
			}
			Offset += Sent;
		}
	}

	TQueue<FFrame, EQueueMode::Spsc> Inbox;
	TAtomic<bool> bClosed{ false };

private:
	bool ReceiveAll(uint8* Dest, int32 Count)
	{
		while (Count > 0 && !bStop)
		{
			if (!Socket->Wait(ESocketWaitConditions::WaitForRead, FTimespan::FromMilliseconds(100)))
			{
				if (Socket->GetConnectionState() != SCS_Connected)
				{
					return false;
				}
				continue;
			}
			int32 Read = 0;
			if (!Socket->Recv(Dest, Count, Read) || Read <= 0)
			{
				return false;
			}
			Dest += Read;
			Count -= Read;
		}
		return !bStop;
	}

	FSocket* Socket;
	TUniquePtr<FRunnableThread> Thread;
	FCriticalSection SendLock;
	TAtomic<bool> bStop{ false };
};

void UMidsentenceBridgeSubsystem::Initialize(FSubsystemCollectionBase& Collection)
{
	Super::Initialize(Collection);
	FParse::Value(FCommandLine::Get(), TEXT("BridgePort="), Port);
	const FIPv4Endpoint Endpoint(FIPv4Address(127, 0, 0, 1), static_cast<uint16>(Port));   // loopback only
	Listener = MakeShared<FTcpListener>(Endpoint, FTimespan::FromMilliseconds(100), /*bInReusable*/ false); // exclusive: never share the port
	Listener->OnConnectionAccepted().BindUObject(this, &UMidsentenceBridgeSubsystem::HandleAccept);
	TickHandle = FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateUObject(this, &UMidsentenceBridgeSubsystem::Tick));
	if (Listener->IsActive())
	{
		UE_LOG(LogMidsentenceBridge, Display, TEXT("Midsentence bridge listening on 127.0.0.1:%d"), Port);
	}
	else
	{
		UE_LOG(LogMidsentenceBridge, Error, TEXT("Midsentence bridge could NOT listen on 127.0.0.1:%d (port in use?). Pass -BridgePort=."), Port);
	}
}

void UMidsentenceBridgeSubsystem::Deinitialize()
{
	FTSTicker::GetCoreTicker().RemoveTicker(TickHandle);
	Listener.Reset();
	{
		FScopeLock Lock(&ConnectionLock);
		Connection.Reset();
	}
	Super::Deinitialize();
}

bool UMidsentenceBridgeSubsystem::HandleAccept(FSocket* Socket, const FIPv4Endpoint& Endpoint)
{
	// Listener thread. The newest backend connection replaces any earlier one.
	TSharedPtr<FConnection, ESPMode::ThreadSafe> Fresh = MakeShared<FConnection, ESPMode::ThreadSafe>(Socket);
	FScopeLock Lock(&ConnectionLock);
	Connection = Fresh;
	bAnnounced = false;
	UE_LOG(LogMidsentenceBridge, Display, TEXT("Backend connected from %s"), *Endpoint.ToString());
	return true;
}

void UMidsentenceBridgeSubsystem::SendJson(const TSharedRef<FJsonObject>& Message)
{
	TSharedPtr<FConnection, ESPMode::ThreadSafe> Conn;
	{
		FScopeLock Lock(&ConnectionLock);
		Conn = Connection;
	}
	if (!Conn)
	{
		return;
	}
	FString Text;
	const TSharedRef<TJsonWriter<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>> Writer =
		TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Text);
	FJsonSerializer::Serialize(Message, Writer);
	const FTCHARToUTF8 Utf8(*Text);
	Conn->Send('J', reinterpret_cast<const uint8*>(Utf8.Get()), Utf8.Length());
}

bool UMidsentenceBridgeSubsystem::Tick(float DeltaTime)
{
	TSharedPtr<FConnection, ESPMode::ThreadSafe> Conn;
	{
		FScopeLock Lock(&ConnectionLock);
		Conn = Connection;
	}
	if (DeltaTime > 0.f)
	{
		const float Fps = 1.f / DeltaTime;
		SmoothedFps = SmoothedFps <= 0.f ? Fps : FMath::Lerp(SmoothedFps, Fps, 0.05f);
	}
	if (!Conn)
	{
		return true;
	}
	if (Conn->bClosed)
	{
		FScopeLock Lock(&ConnectionLock);
		if (Connection == Conn)
		{
			Connection.Reset();
			UE_LOG(LogMidsentenceBridge, Display, TEXT("Backend disconnected"));
		}
		return true;
	}
	if (!bAnnounced)
	{
		bAnnounced = true;
		const TSharedRef<FJsonObject> Ready = MakeShared<FJsonObject>();
		Ready->SetStringField(TEXT("type"), TEXT("ready"));
		Ready->SetBoolField(TEXT("audio2face"), WITH_ACE != 0);
		Ready->SetNumberField(TEXT("protocol"), 1);
		SendJson(Ready);
	}
	FFrame Frame;
	while (Conn->Inbox.Dequeue(Frame))
	{
		Dispatch(Frame);
	}
	const double Now = FPlatformTime::Seconds();
	if (Now - LastStats >= 1.0)
	{
		LastStats = Now;
		SendStats();
	}
	return true;
}

void UMidsentenceBridgeSubsystem::Dispatch(const FFrame& Frame)
{
	if (Frame.Type == 'A')
	{
		if (Frame.Payload.Num() < AudioHeaderBytes + 2)
		{
			return;
		}
		double BackendTime = 0.0;
		uint32 SampleRate = 0;
		uint32 Seq = 0;
		FMemory::Memcpy(&BackendTime, Frame.Payload.GetData(), 8);
		FMemory::Memcpy(&SampleRate, Frame.Payload.GetData() + 8, 4);
		FMemory::Memcpy(&Seq, Frame.Payload.GetData() + 12, 4);
		if (SampleRate < 8000 || SampleRate > 96000)
		{
			return;
		}
		const int32 Count = (Frame.Payload.Num() - AudioHeaderBytes) / 2;
		const TArrayView<const int16> Samples(reinterpret_cast<const int16*>(Frame.Payload.GetData() + AudioHeaderBytes), Count);
		if (Voice.IsValid() && bHaveOffset)
		{
			// Age of this chunk when it reaches the voice: (our clock mapped to backend clock) minus its backend stamp.
			Voice->LastChunkAgeMs = static_cast<float>((FPlatformTime::Seconds() + ClockOffset - BackendTime) * 1000.0);
		}
		OnAudio.Broadcast(Samples, static_cast<int32>(SampleRate), BackendTime, Seq);
		return;
	}
	if (Frame.Type != 'J')
	{
		return;
	}
	const FUTF8ToTCHAR Text(reinterpret_cast<const ANSICHAR*>(Frame.Payload.GetData()), Frame.Payload.Num());
	TSharedPtr<FJsonObject> Object;
	const TSharedRef<TJsonReader<TCHAR>> Reader = TJsonReaderFactory<TCHAR>::Create(FString(Text.Length(), Text.Get()));
	if (!FJsonSerializer::Deserialize(Reader, Object) || !Object.IsValid())
	{
		const TSharedRef<FJsonObject> Error = MakeShared<FJsonObject>();
		Error->SetStringField(TEXT("type"), TEXT("error"));
		Error->SetStringField(TEXT("message"), TEXT("invalid JSON frame"));
		SendJson(Error);
		return;
	}
	const FString Type = Object->GetStringField(TEXT("type"));
	if (Type == TEXT("ping"))
	{
		// Echo the backend's stamp with ours. The backend sends our stamp back as "offset" on the next ping.
		const TSharedRef<FJsonObject> Pong = MakeShared<FJsonObject>();
		Pong->SetStringField(TEXT("type"), TEXT("pong"));
		Pong->SetNumberField(TEXT("t"), Object->GetNumberField(TEXT("t")));
		Pong->SetNumberField(TEXT("unreal_t"), FPlatformTime::Seconds());
		SendJson(Pong);
		double Offset = 0.0;
		if (Object->TryGetNumberField(TEXT("offset"), Offset))
		{
			ClockOffset = Offset;
			bHaveOffset = true;
		}
		return;
	}
	OnMessage.Broadcast(Object.ToSharedRef());
	if (Type == TEXT("stop_speaking") && Voice.IsValid())
	{
		// Report how long the cut took, from the frame arriving on the socket to silence.
		const TSharedRef<FJsonObject> Stopped = MakeShared<FJsonObject>();
		Stopped->SetStringField(TEXT("type"), TEXT("stopped"));
		Stopped->SetNumberField(TEXT("ms"), (FPlatformTime::Seconds() - Frame.ReceivedAt) * 1000.0);
		SendJson(Stopped);
	}
}

void UMidsentenceBridgeSubsystem::SendStats()
{
	const TSharedRef<FJsonObject> Stats = MakeShared<FJsonObject>();
	Stats->SetStringField(TEXT("type"), TEXT("stats"));
	Stats->SetNumberField(TEXT("fps"), SmoothedFps);
	Stats->SetNumberField(TEXT("gpu_ms"), GDynamicRHI ? FPlatformTime::ToMilliseconds(RHIGetGPUFrameCycles()) : 0.0);
	if (Voice.IsValid())
	{
		Stats->SetNumberField(TEXT("buffered_ms"), Voice->BufferedMs());
		Stats->SetNumberField(TEXT("underruns"), Voice->Underruns());
		Stats->SetNumberField(TEXT("chunk_age_ms"), Voice->LastChunkAgeMs);
		Stats->SetNumberField(TEXT("level"), Voice->CurrentLevel());
	}
	Stats->SetBoolField(TEXT("has_voice"), Voice.IsValid());
	SendJson(Stats);
}
