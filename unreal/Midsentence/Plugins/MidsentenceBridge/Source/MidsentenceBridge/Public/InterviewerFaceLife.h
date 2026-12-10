#pragma once

#include "Animation/AnimNodeBase.h"
#include "Components/ActorComponent.h"
#include "CoreMinimal.h"
#include "InterviewerFaceLife.generated.h"

/**
 * The small involuntary movements that make a face look alive, as numbers. AInterviewerDirector writes them every tick;
 * FAnimNode_InterviewerLife turns them into ARKit curves in the face animation graph. Lives on the character actor.
 */
UCLASS(ClassGroup = (Midsentence))
class MIDSENTENCEBRIDGE_API UInterviewerFaceLifeComponent : public UActorComponent
{
	GENERATED_BODY()

public:
	/** 0 = eyes open, 1 = closed. */
	float Blink = 0.f;
	/** Degrees; x > 0 looks to her left, y > 0 looks up. */
	FVector2D EyeAngles = FVector2D::ZeroVector;
	/** 0..1 */
	float Smile = 0.f;
	/** 0..1, inner brows up (attentive listening). */
	float BrowRaise = 0.f;
};

/** Adds blink, eye direction, smile and brow curves (ARKit names) on top of whatever Audio2Face produced. */
USTRUCT(BlueprintInternalUseOnly)
struct MIDSENTENCEBRIDGE_API FAnimNode_InterviewerLife : public FAnimNode_Base
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = Links)
	FPoseLink Source;

	virtual void Initialize_AnyThread(const FAnimationInitializeContext& Context) override;
	virtual void CacheBones_AnyThread(const FAnimationCacheBonesContext& Context) override;
	virtual void Update_AnyThread(const FAnimationUpdateContext& Context) override;
	virtual void Evaluate_AnyThread(FPoseContext& Output) override;
	virtual bool HasPreUpdate() const override { return true; }
	virtual void PreUpdate(const UAnimInstance* InAnimInstance) override;

private:
	TWeakObjectPtr<UInterviewerFaceLifeComponent> Life;
	float Blink = 0.f;
	FVector2D Eyes = FVector2D::ZeroVector;
	float Smile = 0.f;
	float BrowRaise = 0.f;
};
