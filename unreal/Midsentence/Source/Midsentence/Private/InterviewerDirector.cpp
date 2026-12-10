#include "InterviewerDirector.h"

#include "Dom/JsonObject.h"
#include "Animation/AnimInstance.h"
#include "EngineUtils.h"
#include "Misc/ConfigCacheIni.h"
#include "UnrealClient.h"
#include "Animation/AnimationAsset.h"
#include "InterviewerFaceLife.h"
#include "InterviewerVoiceComponent.h"
#include "MidsentenceBridgeSubsystem.h"

namespace
{
	const double BlinkDuration = 0.16;
	const double NodDuration = 0.55;

	float SmoothTo(float Current, float Target, float Dt, float Speed)
	{
		return FMath::FInterpTo(Current, Target, Dt, Speed);
	}
}

AInterviewerDirector::AInterviewerDirector()
{
	PrimaryActorTick.bCanEverTick = true;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
	Voice = CreateDefaultSubobject<UInterviewerVoiceComponent>(TEXT("Voice"));
	Rng.Initialize(FPlatformTime::Cycles());
}

void AInterviewerDirector::BeginPlay()
{
	Super::BeginPlay();
	if (UGameInstance* GI = GetGameInstance())
	{
		if (UMidsentenceBridgeSubsystem* Bridge = GI->GetSubsystem<UMidsentenceBridgeSubsystem>())
		{
			MessageHandle = Bridge->OnMessage.AddUObject(this, &AInterviewerDirector::HandleMessage);
			AudioHandle = Bridge->OnAudio.AddUObject(this, &AInterviewerDirector::HandleAudio);
			Bridge->SetVoice(Voice);
		}
	}

	// The interviewer character is whichever actor in the level carries the "Interviewer" tag (unreal/scripts/mh_make_stage.py).
	FString FaceAnimPath = TEXT("/Game/Interviewers/ABP_Face_ACE.ABP_Face_ACE_C");
	GConfig->GetString(TEXT("Midsentence"), TEXT("FaceAnimClass"), FaceAnimPath, GGameIni);
	for (TActorIterator<AActor> It(GetWorld()); It; ++It)
	{
		if (It->ActorHasTag(TEXT("Interviewer")))
		{
			UClass* FaceAnimClass = LoadClass<UAnimInstance>(nullptr, *FaceAnimPath);
			FString IdlePath = TEXT("/MetaHumanCharacter/Optional/Animation/TemplateAnimations/Technical_Loops/Idle/mhc_mh001_fmn_f_idle.mhc_mh001_fmn_f_idle");
			GConfig->GetString(TEXT("Midsentence"), TEXT("BodyIdleAnimation"), IdlePath, GGameIni);
			UAnimationAsset* BodyIdle = LoadObject<UAnimationAsset>(nullptr, *IdlePath);
			if (!BodyIdle)
			{
				UE_LOG(LogTemp, Warning, TEXT("Midsentence: body idle animation %s not found; the body stays in its reference pose"), *IdlePath);
			}
			const bool bAttached = Voice->AttachToCharacter(*It, FaceAnimClass, BodyIdle);
			UE_LOG(LogTemp, Display, TEXT("Midsentence: interviewer %s, Audio2Face attached=%d, face anim class=%s"),
				*It->GetName(), bAttached, *GetNameSafe(FaceAnimClass));
			break;
		}
	}
}

void AInterviewerDirector::EndPlay(const EEndPlayReason::Type Reason)
{
	if (UGameInstance* GI = GetGameInstance())
	{
		if (UMidsentenceBridgeSubsystem* Bridge = GI->GetSubsystem<UMidsentenceBridgeSubsystem>())
		{
			Bridge->OnMessage.Remove(MessageHandle);
			Bridge->OnAudio.Remove(AudioHandle);
			Bridge->SetVoice(nullptr);
		}
	}
	Super::EndPlay(Reason);
}

void AInterviewerDirector::SetState(EInterviewerState NewState)
{
	if (NewState == State)
	{
		return;
	}
	State = NewState;
	if (State == EInterviewerState::Thinking)
	{
		// A brief glance up and to one side before a hard follow-up.
		ThinkGlance = FVector2D(Rng.FRandRange(8.f, 14.f) * (Rng.FRand() < 0.5f ? -1.f : 1.f), Rng.FRandRange(5.f, 9.f));
	}
	else
	{
		ThinkGlance = FVector2D::ZeroVector;
	}
	SmileTarget = (State == EInterviewerState::Listening) ? 0.18f : 0.06f;
	OnStateChanged(State);
}

void AInterviewerDirector::TriggerNod(float Degrees)
{
	NodStart = Clock;
	NodAmount = Degrees;
}

void AInterviewerDirector::StopSpeaking()
{
	Voice->StopNow();
	InterruptedAt = Clock;
	SetState(EInterviewerState::Listening);
	OnInterrupted();
}

void AInterviewerDirector::HandleAudio(TArrayView<const int16> Samples, int32 SampleRate, double BackendTime, uint32 Seq)
{
	Voice->PushAudio(Samples, SampleRate, BackendTime);
	if (State != EInterviewerState::Speaking)
	{
		SetState(EInterviewerState::Speaking);
	}
}

void AInterviewerDirector::HandleMessage(const TSharedRef<FJsonObject>& Msg)
{
	const FString Type = Msg->GetStringField(TEXT("type"));
	if (Type == TEXT("stop_speaking"))
	{
		StopSpeaking();
	}
	else if (Type == TEXT("state"))
	{
		const FString Value = Msg->GetStringField(TEXT("value"));
		SetState(Value == TEXT("listening") ? EInterviewerState::Listening
			: Value == TEXT("thinking") ? EInterviewerState::Thinking
			: Value == TEXT("speaking") ? EInterviewerState::Speaking
			: EInterviewerState::Idle);
	}
	else if (Type == TEXT("screenshot"))
	{
		// Development aid (scripts/avatar_send_wav.py --shots): save the next rendered frame to a PNG.
		FScreenshotRequest::RequestScreenshot(Msg->GetStringField(TEXT("path")), /*bShowUI*/ false, /*bAddFilenameSuffix*/ false);
	}
	else if (Type == TEXT("audio_end"))
	{
		Voice->EndOfUtterance();
	}
	else if (Type == TEXT("tag"))
	{
		OnSoundTag(FName(*Msg->GetStringField(TEXT("value"))));
	}
	else if (Type == TEXT("gaze"))
	{
		GazeTarget = FVector2D(Msg->GetNumberField(TEXT("x")), Msg->GetNumberField(TEXT("y")));
	}
	else if (Type == TEXT("nod"))
	{
		TriggerNod();
	}
	else if (Type == TEXT("character"))
	{
		OnCharacterSelected(FName(*Msg->GetStringField(TEXT("value"))));
	}
}

void AInterviewerDirector::Tick(float Dt)
{
	Super::Tick(Dt);
	Clock += Dt;

	// When the queued speech has finished playing, fall back to listening on our own.
	if (State == EInterviewerState::Speaking && Voice->HasFinished())
	{
		SetState(EInterviewerState::Listening);
	}

	MouthOpen = SmoothTo(MouthOpen, Voice->CurrentLevel(), Dt, 28.f);

	// Blinks: 2-6 s apart, sometimes doubled; fewer while speaking.
	if (BlinkStart < 0.0 && Clock >= NextBlink)
	{
		BlinkStart = Clock;
	}
	if (BlinkStart >= 0.0)
	{
		const double T = (Clock - BlinkStart) / BlinkDuration;
		BlinkAlpha = T >= 1.0 ? 0.f : FMath::Sin(static_cast<float>(T) * PI);
		if (T >= 1.0)
		{
			BlinkStart = -1.0;
			const bool bDouble = Rng.FRand() < 0.12f;
			NextBlink = Clock + (bDouble ? 0.18 : Rng.FRandRange(2.0f, State == EInterviewerState::Speaking ? 6.5f : 5.0f));
		}
	}

	// Saccades: small jumps every 0.6-2.2 s. Steadier while listening (eye contact), freer when idle.
	if (Clock >= NextSaccade)
	{
		const float Range = State == EInterviewerState::Listening ? 0.8f : State == EInterviewerState::Speaking ? 1.6f : 2.4f;
		SaccadeOffset = FVector2D(Rng.FRandRange(-Range, Range), Rng.FRandRange(-Range * 0.6f, Range * 0.6f));
		NextSaccade = Clock + Rng.FRandRange(0.6f, 2.2f);
	}
	const FVector2D Contact(GazeTarget.X * 12.f, GazeTarget.Y * 8.f);
	const FVector2D EyeGoal = Contact + SaccadeOffset + ThinkGlance;
	EyeAngles.X = SmoothTo(EyeAngles.X, EyeGoal.X, Dt, 40.f);   // eyes move fast
	EyeAngles.Y = SmoothTo(EyeAngles.Y, EyeGoal.Y, Dt, 40.f);

	// Head drift: three slow incommensurate sines so it never loops visibly.
	const float C = static_cast<float>(Clock);
	const float Amp = State == EInterviewerState::Speaking ? 1.6f : 0.8f;
	HeadDrift = FRotator(
		Amp * 0.7f * FMath::Sin(C * 0.31f) + ThinkGlance.Y * 0.25f,
		Amp * FMath::Sin(C * 0.23f + 1.3f) + ThinkGlance.X * 0.3f + Contact.X * 0.15f,
		Amp * 0.4f * FMath::Sin(C * 0.17f + 2.1f));

	// Nods and the small flinch when interrupted.
	NodPitch = 0.f;
	if (NodStart >= 0.0)
	{
		const double T = (Clock - NodStart) / NodDuration;
		NodPitch = T >= 1.0 ? 0.f : NodAmount * FMath::Sin(static_cast<float>(T) * PI);
		if (T >= 1.0)
		{
			NodStart = -1.0;
		}
	}
	if (InterruptedAt >= 0.0)
	{
		const double T = (Clock - InterruptedAt) / 0.35;
		NodPitch -= T >= 1.0 ? 0.f : 2.5f * FMath::Sin(static_cast<float>(T) * PI);
		if (T >= 1.0)
		{
			InterruptedAt = -1.0;
		}
	}

	LeanIn = SmoothTo(LeanIn, State == EInterviewerState::Listening ? 3.f : 0.f, Dt, 1.2f);
	Smile = SmoothTo(Smile, SmileTarget, Dt, 1.5f);
	Breath = 0.5f + 0.5f * FMath::Sin(C * (2.f * PI / 4.2f));   // about 14 breaths a minute

	if (UInterviewerFaceLifeComponent* Life = Voice ? Voice->FaceLife.Get() : nullptr)
	{
		Life->Blink = BlinkAlpha;
		Life->EyeAngles = EyeAngles;
		Life->Smile = Smile;
		Life->BrowRaise = State == EInterviewerState::Listening ? 0.35f : 0.f;
	}
}

void AMidsentenceGameMode::BeginPlay()
{
	Super::BeginPlay();
	if (!TActorIterator<AInterviewerDirector>(GetWorld()))
	{
		GetWorld()->SpawnActor<AInterviewerDirector>();
	}
}
