#include "InterviewerFaceLife.h"

#include "Animation/AnimInstance.h"
#include "Components/SkeletalMeshComponent.h"
#include "GameFramework/Actor.h"

void FAnimNode_InterviewerLife::Initialize_AnyThread(const FAnimationInitializeContext& Context)
{
	FAnimNode_Base::Initialize_AnyThread(Context);
	Source.Initialize(Context);
}

void FAnimNode_InterviewerLife::CacheBones_AnyThread(const FAnimationCacheBonesContext& Context)
{
	Source.CacheBones(Context);
}

void FAnimNode_InterviewerLife::Update_AnyThread(const FAnimationUpdateContext& Context)
{
	Source.Update(Context);
}

void FAnimNode_InterviewerLife::PreUpdate(const UAnimInstance* InAnimInstance)
{
	// Game thread: copy the values so Evaluate (worker thread) never touches the component.
	if (!Life.IsValid())
	{
		if (const USkeletalMeshComponent* Mesh = InAnimInstance->GetSkelMeshComponent())
		{
			if (const AActor* Owner = Mesh->GetOwner())
			{
				Life = Owner->FindComponentByClass<UInterviewerFaceLifeComponent>();
			}
		}
	}
	if (const UInterviewerFaceLifeComponent* L = Life.Get())
	{
		Blink = L->Blink;
		Eyes = L->EyeAngles;
		Smile = L->Smile;
		BrowRaise = L->BrowRaise;
	}
}

void FAnimNode_InterviewerLife::Evaluate_AnyThread(FPoseContext& Output)
{
	Source.Evaluate(Output);

	auto AtLeast = [&Output](const TCHAR* Name, float Value)
	{
		const FName Curve(Name);
		Output.Curve.Set(Curve, FMath::Clamp(FMath::Max(Output.Curve.Get(Curve), Value), 0.f, 1.f));
	};
	auto Add = [&Output](const TCHAR* Name, float Value)
	{
		const FName Curve(Name);
		Output.Curve.Set(Curve, FMath::Clamp(Output.Curve.Get(Curve) + Value, 0.f, 1.f));
	};

	AtLeast(TEXT("EyeBlinkLeft"), Blink);
	AtLeast(TEXT("EyeBlinkRight"), Blink);

	// ARKit eye curves reach full value at roughly 30 degrees.
	const float Yaw = FMath::Clamp(Eyes.X / 30.f, -1.f, 1.f);     // > 0: towards her left
	const float Pitch = FMath::Clamp(Eyes.Y / 25.f, -1.f, 1.f);   // > 0: up
	Add(TEXT("EyeLookOutLeft"), FMath::Max(Yaw, 0.f));
	Add(TEXT("EyeLookInRight"), FMath::Max(Yaw, 0.f));
	Add(TEXT("EyeLookInLeft"), FMath::Max(-Yaw, 0.f));
	Add(TEXT("EyeLookOutRight"), FMath::Max(-Yaw, 0.f));
	Add(TEXT("EyeLookUpLeft"), FMath::Max(Pitch, 0.f));
	Add(TEXT("EyeLookUpRight"), FMath::Max(Pitch, 0.f));
	Add(TEXT("EyeLookDownLeft"), FMath::Max(-Pitch, 0.f));
	Add(TEXT("EyeLookDownRight"), FMath::Max(-Pitch, 0.f));

	Add(TEXT("MouthSmileLeft"), Smile * 0.6f);
	Add(TEXT("MouthSmileRight"), Smile * 0.6f);
	Add(TEXT("CheekSquintLeft"), Smile * 0.3f);
	Add(TEXT("CheekSquintRight"), Smile * 0.3f);
	Add(TEXT("BrowInnerUp"), BrowRaise * 0.5f);
}
