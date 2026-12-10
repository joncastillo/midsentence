#pragma once

#include "Containers/Queue.h"
#include "Containers/Ticker.h"
#include "CoreMinimal.h"
#include "Subsystems/GameInstanceSubsystem.h"
#include "MidsentenceBridgeSubsystem.generated.h"

class FJsonObject;
class FSocket;
class FTcpListener;
class UInterviewerVoiceComponent;
struct FIPv4Endpoint;

/**
 * Local TCP server (127.0.0.1 only) that the Midsentence backend connects to.
 *
 * Frame: uint32 little-endian payload length, uint8 type, payload.
 *   'J' payload = UTF-8 JSON, e.g. {"type":"state","value":"listening"}, {"type":"stop_speaking"}, {"type":"ping","t":1.5}
 *   'A' payload = float64 backend time (s), uint32 sample rate, uint32 sequence, then PCM16 mono samples
 * Replies are 'J' frames: ready, pong, stats, stopped, error.
 */
UCLASS()
class MIDSENTENCEBRIDGE_API UMidsentenceBridgeSubsystem : public UGameInstanceSubsystem
{
	GENERATED_BODY()

public:
	virtual void Initialize(FSubsystemCollectionBase& Collection) override;
	virtual void Deinitialize() override;

	DECLARE_MULTICAST_DELEGATE_OneParam(FOnMessage, const TSharedRef<FJsonObject>&);
	DECLARE_MULTICAST_DELEGATE_FourParams(FOnAudio, TArrayView<const int16>, int32, double, uint32);

	/** Every JSON message from the backend, on the game thread. */
	FOnMessage OnMessage;
	/** Every audio chunk, on the game thread: samples, sample rate, backend timestamp, sequence. */
	FOnAudio OnAudio;

	void SendJson(const TSharedRef<FJsonObject>& Message);
	void SetVoice(UInterviewerVoiceComponent* InVoice) { Voice = InVoice; }

private:
	struct FFrame
	{
		uint8 Type = 0;
		TArray<uint8> Payload;
		double ReceivedAt = 0.0;
	};
	class FConnection;

	bool HandleAccept(FSocket* Socket, const FIPv4Endpoint& Endpoint);
	bool Tick(float DeltaTime);
	void Dispatch(const FFrame& Frame);
	void SendStats();

	TSharedPtr<FTcpListener> Listener;
	TSharedPtr<FConnection, ESPMode::ThreadSafe> Connection;
	FCriticalSection ConnectionLock;
	FTSTicker::FDelegateHandle TickHandle;
	TWeakObjectPtr<UInterviewerVoiceComponent> Voice;

	int32 Port = 18790;
	bool bAnnounced = false;
	double LastStats = 0.0;
	float SmoothedFps = 0.f;
	/** Backend clock minus our clock, from the latest ping; lets chunk age be measured across two clocks. */
	double ClockOffset = 0.0;
	bool bHaveOffset = false;
};
