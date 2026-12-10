#include "InterviewerVoiceComponent.h"

#include "AudioDefines.h"
#include "Components/AudioComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Animation/AnimationAsset.h"
#include "GameFramework/Actor.h"
#include "InterviewerFaceLife.h"
#include "Sound/SoundWaveProcedural.h"

#if WITH_ACE
#include "ACEAudioCurveSourceComponent.h"
#include "ACERuntimeModule.h"
#include "ACETypes.h"
#include "Audio2FaceParameters.h"
#endif

UInterviewerVoiceComponent::UInterviewerVoiceComponent()
{
	PrimaryComponentTick.bCanEverTick = true;
}

void UInterviewerVoiceComponent::BeginPlay()
{
	Super::BeginPlay();
	Audio = NewObject<UAudioComponent>(GetOwner(), TEXT("InterviewerAudio"));
	Audio->bAutoActivate = false;
	Audio->bAllowSpatialization = false;   // a video call voice, not a positioned source
	Audio->bIsUISound = true;              // keeps playing if the game is paused
	Audio->RegisterComponent();
	EnsureWave(Rate);
}

bool UInterviewerVoiceComponent::AttachToCharacter(AActor* Character, UClass* FaceAnimClass, UAnimationAsset* BodyIdle)
{
#if WITH_ACE
	if (!Character)
	{
		return false;
	}
	USkeletalMeshComponent* Face = nullptr;
	USkeletalMeshComponent* Body = nullptr;
	for (UActorComponent* Component : Character->GetComponents())
	{
		USkeletalMeshComponent* Mesh = Cast<USkeletalMeshComponent>(Component);
		if (Mesh && Mesh->GetFName() == FName(TEXT("Face")))
		{
			Face = Mesh;
		}
		else if (Mesh && Mesh->GetFName() == FName(TEXT("Body")))
		{
			Body = Mesh;
		}
	}
	if (!Face)
	{
		return false;
	}
	// The ACE animation node looks for this component among the components of the actor that owns the face mesh.
	UACEAudioCurveSourceComponent* Source = NewObject<UACEAudioCurveSourceComponent>(Character, TEXT("AceCurveSource"));
	Character->AddInstanceComponent(Source);
	Source->RegisterComponent();
	if (FaceAnimClass)
	{
		Face->SetAnimInstanceClass(FaceAnimClass);
	}
	AceConsumer = Source;

	FaceLife = NewObject<UInterviewerFaceLifeComponent>(Character, TEXT("InterviewerFaceLife"));
	Character->AddInstanceComponent(FaceLife);
	FaceLife->RegisterComponent();

	// The face copies its pose from the body, so a looping body idle also moves the head and shoulders.
	if (Body && BodyIdle)
	{
		Body->PlayAnimation(BodyIdle, /*bLooping*/ true);
	}

	UAudio2FaceParameters* Params = NewObject<UAudio2FaceParameters>(this);
	FAudio2FaceParameterHelper Helper;
	Helper.LowerFaceStrength = LowerFaceStrength;
	Helper.UpperFaceStrength = UpperFaceStrength;
	Helper.SkinStrength = SkinStrength;
	Params->SetParametersFromStruct(Helper, /*bReplaceCurrentParams*/ true);
	AceParams = Params;

	// Load the model now (a few seconds) so the first words of the interview are not delayed.
	FACERuntimeModule::Get().AllocateA2F3DResources(AceProvider);
	return true;
#else
	return false;
#endif
}

void UInterviewerVoiceComponent::EnsureWave(int32 SampleRate)
{
	if (Wave && Rate == SampleRate)
	{
		return;
	}
	Rate = SampleRate;
	Wave = NewObject<USoundWaveProcedural>(this);
	Wave->SetSampleRate(SampleRate);
	Wave->NumChannels = 1;
	Wave->Duration = INDEFINITELY_LOOPING_DURATION;
	Wave->SoundGroup = SOUNDGROUP_Voice;
	Wave->bLooping = false;
	Wave->OnSoundWaveProceduralUnderflow.BindLambda([this](USoundWaveProcedural*, int32)
	{
		if (!bUtteranceEnded && bAnythingQueued)
		{
			++UnderrunCount;   // ran dry in the middle of speech: the network or the model fell behind
		}
	});
	if (Audio)
	{
		Audio->SetSound(Wave);
	}
	QueuedSamples = 0;
	Envelope.Reset();
}

void UInterviewerVoiceComponent::PushAudio(TArrayView<const int16> Samples, int32 SampleRate, double BackendTime)
{
	if (Samples.Num() == 0)
	{
		return;
	}
	bUtteranceEnded = false;
	bAnythingQueued = true;

#if WITH_ACE
	if (IACEAnimDataConsumer* Consumer = Cast<UACEAudioCurveSourceComponent>(AceConsumer))
	{
		// ACE resamples, animates the face and plays the audio in sync. Blocks until the samples are handed over.
		FAudio2FaceEmotion Emotion;
		Emotion.OverallEmotionStrength = EmotionStrength;
		Emotion.DetectedEmotionContrast = 1.3f;
		FACERuntimeModule::Get().AnimateFromAudioSamples(Consumer, Samples, 1, SampleRate, false,
			TOptional<FAudio2FaceEmotion>(Emotion), Cast<UAudio2FaceParameters>(AceParams), AceProvider);
		bAceSessionOpen = true;
		return;
	}
#endif

	EnsureWave(SampleRate);
	Wave->QueueAudio(reinterpret_cast<const uint8*>(Samples.GetData()), Samples.Num() * sizeof(int16));
	QueuedSamples += Samples.Num();

	double Sum = 0.0;
	for (const int16 S : Samples)
	{
		const double F = S / 32768.0;
		Sum += F * F;
	}
	Envelope.Add({ QueuedSamples, static_cast<float>(FMath::Sqrt(Sum / Samples.Num())) });

	if (!Audio->IsPlaying())
	{
		Audio->Play();
	}
}

void UInterviewerVoiceComponent::EndOfUtterance()
{
	bUtteranceEnded = true;
#if WITH_ACE
	if (bAceSessionOpen)
	{
		if (IACEAnimDataConsumer* Consumer = Cast<UACEAudioCurveSourceComponent>(AceConsumer))
		{
			FACERuntimeModule::Get().EndAudioSamples(Consumer);
		}
		bAceSessionOpen = false;
	}
#endif
}

void UInterviewerVoiceComponent::StopNow()
{
	const double Start = FPlatformTime::Seconds();
#if WITH_ACE
	if (IACEAnimDataConsumer* Consumer = Cast<UACEAudioCurveSourceComponent>(AceConsumer))
	{
		// Cancel generation, then close the session so the next utterance is accepted.
		FACERuntimeModule::Get().CancelAnimationGeneration(Consumer);
		FACERuntimeModule::Get().EndAudioSamples(Consumer);
		// Cancel alone lets buffered audio and animation play out. Stop() (2.5 source) zeroes the volume, stops the
		// audio component, detaches the consumer and clears the animation buffer in the same frame.
		if (UACEAudioCurveSourceComponent* Source = Cast<UACEAudioCurveSourceComponent>(AceConsumer))
		{
			Source->Stop();
		}
		bAceSessionOpen = false;
	}
#endif
	if (Audio)
	{
		Audio->Stop();
	}
	if (Wave)
	{
		Wave->ResetAudio();
	}
	QueuedSamples = 0;
	Envelope.Reset();
	Level = 0.f;
	bUtteranceEnded = true;
	bAnythingQueued = false;
	LastStopMs = static_cast<float>((FPlatformTime::Seconds() - Start) * 1000.0);
}

int64 UInterviewerVoiceComponent::PlayedSamples() const
{
	if (!Wave)
	{
		return 0;
	}
	return QueuedSamples - Wave->GetAvailableAudioByteCount() / static_cast<int32>(sizeof(int16));
}

float UInterviewerVoiceComponent::BufferedMs() const
{
	return Wave ? Wave->GetAvailableAudioByteCount() / static_cast<float>(sizeof(int16)) * 1000.f / Rate : 0.f;
}

bool UInterviewerVoiceComponent::HasFinished() const
{
	return bUtteranceEnded && bAnythingQueued && Wave && Wave->GetAvailableAudioByteCount() == 0;
}

void UInterviewerVoiceComponent::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTickFunction)
{
	Super::TickComponent(DeltaTime, TickType, ThisTickFunction);

	// Level of the chunk under the play cursor.
	const int64 Cursor = PlayedSamples();
	int32 Drop = 0;
	float Target = 0.f;
	for (int32 i = 0; i < Envelope.Num(); ++i)
	{
		if (Envelope[i].EndSample <= Cursor)
		{
			Drop = i + 1;
			continue;
		}
		Target = FMath::Clamp(Envelope[i].Rms * 6.f, 0.f, 1.f);   // speech RMS is small; scale into 0..1
		break;
	}
	if (Drop > 0)
	{
		Envelope.RemoveAt(0, Drop, EAllowShrinking::No);
	}
	Level = Target;

	if (HasFinished())
	{
		bAnythingQueued = false;
		if (Audio && Audio->IsPlaying())
		{
			Audio->Stop();   // stop pulling silence; the next utterance restarts it
		}
		QueuedSamples = 0;
	}
}
