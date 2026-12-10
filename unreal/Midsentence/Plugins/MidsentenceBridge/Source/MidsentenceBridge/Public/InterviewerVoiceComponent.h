#pragma once

#include "Components/ActorComponent.h"
#include "CoreMinimal.h"
#include "InterviewerVoiceComponent.generated.h"

class UAudioComponent;
class USoundWaveProcedural;

/**
 * Plays the interviewer's speech from PCM chunks as they arrive, and can cut it instantly for barge-in.
 *
 * Without Audio2Face it plays through a procedural sound wave and exposes an audio level for a stand-in jaw.
 * With Audio2Face (WITH_ACE) the same chunks are handed to ACE, which animates the face and plays the audio itself.
 */
UCLASS(ClassGroup = (Midsentence), meta = (BlueprintSpawnableComponent))
class MIDSENTENCEBRIDGE_API UInterviewerVoiceComponent : public UActorComponent
{
	GENERATED_BODY()

public:
	UInterviewerVoiceComponent();
	virtual void BeginPlay() override;
	virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTickFunction) override;

	void PushAudio(TArrayView<const int16> Samples, int32 SampleRate, double BackendTime);
	void EndOfUtterance();

	/** Barge-in: drop everything queued and go silent now. */
	UFUNCTION(BlueprintCallable, Category = "Interviewer|Voice")
	void StopNow();

	/** 0..1 loudness of the audio being played right now. */
	UFUNCTION(BlueprintPure, Category = "Interviewer|Voice")
	float CurrentLevel() const { return Level; }

	/** True once an utterance has ended and all of it has been played. */
	bool HasFinished() const;

	float BufferedMs() const;
	int32 Underruns() const { return UnderrunCount; }
	/** Milliseconds between a chunk reaching the backend and reaching this component (clock offset removed by ping). */
	float LastChunkAgeMs = 0.f;
	/** Milliseconds from stop request to silence, measured on the last barge-in. */
	float LastStopMs = 0.f;

	/**
	 * Makes Audio2Face drive this character: sets FaceAnimClass (an animation blueprint containing the "Apply ACE Face
	 * Animations" node) on its "Face" skeletal mesh and adds the ACE curve-source component, which also plays the audio.
	 * Returns false without ACE, or if the actor has no "Face" skeletal mesh component.
	 */
	bool AttachToCharacter(AActor* Character, UClass* FaceAnimClass, class UAnimationAsset* BodyIdle = nullptr);

	/** Blink, eye, smile and brow values for the attached character; the director writes them every tick. Null until attached. */
	UPROPERTY()
	TObjectPtr<class UInterviewerFaceLifeComponent> FaceLife;

	/**
	 * Audio2Face strengths (plugin neutral is 1.0, range 0..2). At 1.0 the mouth barely opens on a MetaHuman, so the
	 * lower face is pushed and the upper face and skin follow. EmotionStrength scales the emotion detected in the voice.
	 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Interviewer|Voice")
	float LowerFaceStrength = 1.6f;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Interviewer|Voice")
	float UpperFaceStrength = 1.4f;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Interviewer|Voice")
	float SkinStrength = 1.2f;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Interviewer|Voice")
	float EmotionStrength = 0.9f;

	/**
	 * Which Audio2Face model animates the face. The plugin default is the *cloud* provider ("RemoteA2F"), which fails
	 * without a server, so a local one must be named: "LocalA2F-Claire-AR" (female) or "LocalA2F-James-AR" (male).
	 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Interviewer|Voice")
	FName AceProvider = FName(TEXT("LocalA2F-Claire-AR"));

	/** The component Audio2Face should animate (an ACEAudioCurveSourceComponent on the MetaHuman's face). */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Interviewer|Voice")
	TObjectPtr<UActorComponent> AceConsumer;

private:
	struct FEnvelopePoint
	{
		int64 EndSample;
		float Rms;
	};

	UPROPERTY()
	TObjectPtr<USoundWaveProcedural> Wave;

	/** A UAudio2FaceParameters when ACE is present (typed as UObject so this header compiles without the plugin). */
	UPROPERTY()
	TObjectPtr<UObject> AceParams;

	UPROPERTY()
	TObjectPtr<UAudioComponent> Audio;

	int32 Rate = 24000;
	int64 QueuedSamples = 0;
	TArray<FEnvelopePoint> Envelope;
	float Level = 0.f;
	bool bUtteranceEnded = true;
	bool bAnythingQueued = false;
	int32 UnderrunCount = 0;
	bool bAceSessionOpen = false;

	int64 PlayedSamples() const;
	void EnsureWave(int32 SampleRate);
};
