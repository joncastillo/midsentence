#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "GameFramework/GameModeBase.h"
#include "InterviewerDirector.generated.h"

class FJsonObject;
class UInterviewerVoiceComponent;

UENUM(BlueprintType)
enum class EInterviewerState : uint8
{
	Idle,
	Listening,
	Thinking,
	Speaking,
};

/**
 * Turns bridge events into values an Animation Blueprint can read every frame.
 *
 * All timing behaviour (blinks, saccades, drift, nods, the interrupted reaction) is computed here in C++ so it is
 * deterministic and testable; the AnimBP only applies the numbers to the MetaHuman's face and body controls.
 */
UCLASS()
class MIDSENTENCE_API AInterviewerDirector : public AActor
{
	GENERATED_BODY()

public:
	AInterviewerDirector();
	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;
	virtual void Tick(float DeltaSeconds) override;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Interviewer")
	TObjectPtr<UInterviewerVoiceComponent> Voice;

	UPROPERTY(BlueprintReadOnly, Category = "Interviewer")
	EInterviewerState State = EInterviewerState::Idle;

	/** 0..1 jaw opening from the audio envelope. Used only until Audio2Face drives the face. */
	UPROPERTY(BlueprintReadOnly, Category = "Interviewer|Face")
	float MouthOpen = 0.f;

	/** 0 = eyes open, 1 = closed. */
	UPROPERTY(BlueprintReadOnly, Category = "Interviewer|Face")
	float BlinkAlpha = 0.f;

	/** Eye direction in degrees (yaw, pitch): gaze toward the candidate plus saccades and thinking glances. */
	UPROPERTY(BlueprintReadOnly, Category = "Interviewer|Face")
	FVector2D EyeAngles = FVector2D::ZeroVector;

	/** Slow head drift in degrees (pitch, yaw, roll). Never exactly zero for long. */
	UPROPERTY(BlueprintReadOnly, Category = "Interviewer|Body")
	FRotator HeadDrift = FRotator::ZeroRotator;

	/** Additive head pitch for nods, degrees. */
	UPROPERTY(BlueprintReadOnly, Category = "Interviewer|Body")
	float NodPitch = 0.f;

	/** Forward lean in degrees; rises a little while listening. */
	UPROPERTY(BlueprintReadOnly, Category = "Interviewer|Body")
	float LeanIn = 0.f;

	/** 0..1 breathing cycle. */
	UPROPERTY(BlueprintReadOnly, Category = "Interviewer|Body")
	float Breath = 0.f;

	/** 0..1 soft smile. */
	UPROPERTY(BlueprintReadOnly, Category = "Interviewer|Face")
	float Smile = 0.f;

	/** Where the candidate is on screen, -1..1 in x and y. Eye contact aims here. */
	UPROPERTY(BlueprintReadOnly, Category = "Interviewer")
	FVector2D GazeTarget = FVector2D::ZeroVector;

	/** laugh, sigh, breath, cough: play a short facial and body reaction. */
	UFUNCTION(BlueprintImplementableEvent, Category = "Interviewer")
	void OnSoundTag(FName Tag);

	UFUNCTION(BlueprintImplementableEvent, Category = "Interviewer")
	void OnInterrupted();

	UFUNCTION(BlueprintImplementableEvent, Category = "Interviewer")
	void OnCharacterSelected(FName Character);

	UFUNCTION(BlueprintImplementableEvent, Category = "Interviewer")
	void OnStateChanged(EInterviewerState NewState);

	UFUNCTION(BlueprintCallable, Category = "Interviewer")
	void SetState(EInterviewerState NewState);

	/** Small nod, e.g. at a phrase boundary in the candidate's speech. */
	UFUNCTION(BlueprintCallable, Category = "Interviewer")
	void TriggerNod(float Degrees = 4.f);

private:
	void HandleMessage(const TSharedRef<FJsonObject>& Msg);
	void HandleAudio(TArrayView<const int16> Samples, int32 SampleRate, double BackendTime, uint32 Seq);
	void StopSpeaking();

	FDelegateHandle MessageHandle;
	FDelegateHandle AudioHandle;
	FRandomStream Rng;
	double Clock = 0.0;
	double NextBlink = 2.0;
	double BlinkStart = -1.0;
	double NextSaccade = 1.0;
	FVector2D SaccadeOffset = FVector2D::ZeroVector;
	FVector2D ThinkGlance = FVector2D::ZeroVector;
	double NodStart = -1.0;
	float NodAmount = 0.f;
	double InterruptedAt = -1.0;
	float SmileTarget = 0.f;
};

/** Spawns a director when the level does not already contain one, so the app runs with no authored map. */
UCLASS()
class MIDSENTENCE_API AMidsentenceGameMode : public AGameModeBase
{
	GENERATED_BODY()

public:
	virtual void BeginPlay() override;
};
