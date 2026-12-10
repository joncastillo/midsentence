#pragma once

#include "AnimGraphNode_Base.h"
#include "InterviewerFaceLife.h"
#include "AnimGraphNode_InterviewerLife.generated.h"

/** Graph node for FAnimNode_InterviewerLife ("Interviewer Life": blink, eyes, smile, brows). */
UCLASS(MinimalAPI)
class UAnimGraphNode_InterviewerLife : public UAnimGraphNode_Base
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, Category = Settings)
	FAnimNode_InterviewerLife Node;

public:
	virtual FText GetNodeTitle(ENodeTitleType::Type TitleType) const override { return FText::FromString(TEXT("Interviewer Life")); }
	virtual FText GetTooltipText() const override { return FText::FromString(TEXT("Blink, eye direction, smile and brow curves from the interviewer director")); }
	virtual FText GetMenuCategory() const override { return FText::FromString(TEXT("Midsentence")); }
};
