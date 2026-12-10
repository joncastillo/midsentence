#pragma once

#include "CoreMinimal.h"
#include "Kismet/BlueprintFunctionLibrary.h"
#include "MidsentenceAnimGraphTools.generated.h"

class UAnimBlueprint;
class UPoseAsset;

/** Animation-graph edits for the interviewer set-up scripts (unreal/scripts/mh_wire_ace.py). */
UCLASS()
class MIDSENTENCEEDITORTOOLS_API UMidsentenceAnimGraphTools : public UBlueprintFunctionLibrary
{
	GENERATED_BODY()

public:
	/** One line per node of every animation graph: class, title, and what each pin is linked to. */
	UFUNCTION(BlueprintCallable, Category = "Midsentence")
	static FString DumpAnimGraphs(UAnimBlueprint* AnimBlueprint);

	/**
	 * Puts "Apply ACE Face Animations", then "Interviewer Life" (blink, eyes, smile), then a pose-asset node (ARKit curves -> MetaHuman curves) directly before the
	 * Output Pose of the main AnimGraph, then compiles. Does nothing if an ACE node is already there.
	 * Returns a text report starting with "ok" or "error".
	 */
	UFUNCTION(BlueprintCallable, Category = "Midsentence")
	static FString InsertAceNodes(UAnimBlueprint* AnimBlueprint, UPoseAsset* ArkitMappingPose);
};
