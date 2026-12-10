#include "MidsentenceAnimGraphTools.h"

#include "Animation/AnimBlueprint.h"
#include "Animation/PoseAsset.h"
#include "AnimGraphNode_Base.h"
#include "AnimGraphNode_InterviewerLife.h"
#include "AnimGraphNode_PoseBlendNode.h"
#include "AnimGraphNode_Root.h"
#include "EdGraph/EdGraph.h"
#include "EdGraph/EdGraphPin.h"
#include "EdGraph/EdGraphSchema.h"
#include "Kismet2/BlueprintEditorUtils.h"
#include "Kismet2/KismetEditorUtilities.h"
#include "Modules/ModuleManager.h"

IMPLEMENT_MODULE(FDefaultModuleImpl, MidsentenceEditorTools)

namespace
{
	const TCHAR* AceNodeClassPath = TEXT("/Script/ACEGraphNode.AnimGraphNode_ApplyACEAnimation");

	void AllGraphs(UAnimBlueprint* Bp, TArray<UEdGraph*>& Out)
	{
		Bp->GetAllGraphs(Out);
	}

	UEdGraphPin* FirstPin(UEdGraphNode* Node, EEdGraphPinDirection Dir, const TCHAR* PreferredName)
	{
		UEdGraphPin* Fallback = nullptr;
		for (UEdGraphPin* Pin : Node->Pins)
		{
			if (Pin->Direction != Dir || Pin->bHidden)
			{
				continue;
			}
			if (Pin->PinName == FName(PreferredName))
			{
				return Pin;
			}
			if (!Fallback && Pin->PinType.PinCategory == UEdGraphSchema_K2::PC_Struct)
			{
				Fallback = Pin;
			}
		}
		return Fallback;
	}

	UEdGraphNode* AddNode(UEdGraph* Graph, UClass* Class, int32 X, int32 Y, TFunctionRef<void(UEdGraphNode*)> Configure)
	{
		UEdGraphNode* Node = NewObject<UEdGraphNode>(Graph, Class, NAME_None, RF_Transactional);
		Graph->AddNode(Node, /*bFromUI*/ false, /*bSelectNewNode*/ false);
		Node->CreateNewGuid();
		Node->PostPlacedNewNode();
		Configure(Node);
		Node->AllocateDefaultPins();
		Node->NodePosX = X;
		Node->NodePosY = Y;
		return Node;
	}
}

FString UMidsentenceAnimGraphTools::DumpAnimGraphs(UAnimBlueprint* AnimBlueprint)
{
	if (!AnimBlueprint)
	{
		return TEXT("error: no animation blueprint");
	}
	FString Out = FString::Printf(TEXT("blueprint %s parent=%s skeleton=%s\n"), *AnimBlueprint->GetPathName(),
		*GetNameSafe(AnimBlueprint->ParentClass), *GetNameSafe(AnimBlueprint->TargetSkeleton));
	TArray<UEdGraph*> Graphs;
	AllGraphs(AnimBlueprint, Graphs);
	for (UEdGraph* Graph : Graphs)
	{
		Out += FString::Printf(TEXT("graph %s (%d nodes)\n"), *Graph->GetName(), Graph->Nodes.Num());
		for (UEdGraphNode* Node : Graph->Nodes)
		{
			if (!Node)
			{
				continue;
			}
			Out += FString::Printf(TEXT("  %s [%s] \"%s\"\n"), *Node->GetName(), *Node->GetClass()->GetName(),
				*Node->GetNodeTitle(ENodeTitleType::ListView).ToString().Replace(TEXT("\n"), TEXT(" ")));
			for (UEdGraphPin* Pin : Node->Pins)
			{
				if (Pin->LinkedTo.Num() == 0)
				{
					continue;
				}
				FString Links;
				for (UEdGraphPin* Other : Pin->LinkedTo)
				{
					Links += FString::Printf(TEXT("%s.%s "), *Other->GetOwningNode()->GetName(), *Other->PinName.ToString());
				}
				Out += FString::Printf(TEXT("    %s %s -> %s\n"), Pin->Direction == EGPD_Input ? TEXT("in ") : TEXT("out"), *Pin->PinName.ToString(), *Links);
			}
		}
	}
	return Out;
}

FString UMidsentenceAnimGraphTools::InsertAceNodes(UAnimBlueprint* AnimBlueprint, UPoseAsset* ArkitMappingPose)
{
	if (!AnimBlueprint || !ArkitMappingPose)
	{
		return TEXT("error: need an animation blueprint and the ARKit mapping pose asset");
	}
	UClass* AceClass = LoadClass<UAnimGraphNode_Base>(nullptr, AceNodeClassPath);
	if (!AceClass)
	{
		return FString::Printf(TEXT("error: %s not found (is the NV_ACE_Reference plugin enabled?)"), AceNodeClassPath);
	}

	TArray<UEdGraph*> Graphs;
	AllGraphs(AnimBlueprint, Graphs);
	UAnimGraphNode_Root* Root = nullptr;
	for (UEdGraph* Graph : Graphs)
	{
		for (UEdGraphNode* Node : Graph->Nodes)
		{
			if (Node && Node->IsA(AceClass))
			{
				// Wired by an earlier version of this tool: add the life node after the ACE node if it is not there yet.
				for (UEdGraphNode* Other : Graph->Nodes)
				{
					if (Other && Other->IsA<UAnimGraphNode_InterviewerLife>())
					{
						return TEXT("ok: already has the ACE and life nodes, nothing changed");
					}
				}
				UEdGraphPin* ExistingOut = FirstPin(Node, EGPD_Output, TEXT("Pose"));
				UEdGraphPin* Downstream = ExistingOut && ExistingOut->LinkedTo.Num() > 0 ? ExistingOut->LinkedTo[0] : nullptr;
				if (!Downstream)
				{
					return TEXT("error: existing ACE node has no output link");
				}
				AnimBlueprint->Modify();
				Graph->Modify();
				UEdGraphNode* Added = AddNode(Graph, UAnimGraphNode_InterviewerLife::StaticClass(), Node->NodePosX + 200, Node->NodePosY + 120, [](UEdGraphNode*) {});
				UEdGraphPin* In = FirstPin(Added, EGPD_Input, TEXT("Source"));
				UEdGraphPin* Out = FirstPin(Added, EGPD_Output, TEXT("Pose"));
				if (!In || !Out)
				{
					return TEXT("error: life node pins missing");
				}
				ExistingOut->BreakAllPinLinks();
				ExistingOut->MakeLinkTo(In);
				Out->MakeLinkTo(Downstream);
				FBlueprintEditorUtils::MarkBlueprintAsStructurallyModified(AnimBlueprint);
				FKismetEditorUtilities::CompileBlueprint(AnimBlueprint);
				AnimBlueprint->MarkPackageDirty();
				return FString::Printf(TEXT("ok: life node added after the existing ACE node, status=%d"), (int32)AnimBlueprint->Status);
			}
			if (!Root && Graph->GetFName() == FName(TEXT("AnimGraph")))
			{
				Root = Cast<UAnimGraphNode_Root>(Node);
			}
		}
	}
	if (!Root)
	{
		return TEXT("error: no Output Pose node in a graph called AnimGraph");
	}
	UEdGraph* Graph = Root->GetGraph();
	UEdGraphPin* RootIn = FirstPin(Root, EGPD_Input, TEXT("Result"));
	if (!RootIn)
	{
		return TEXT("error: Output Pose has no input pin");
	}
	UEdGraphPin* Upstream = RootIn->LinkedTo.Num() > 0 ? RootIn->LinkedTo[0] : nullptr;

	AnimBlueprint->Modify();
	Graph->Modify();
	UEdGraphNode* Ace = AddNode(Graph, AceClass, Root->NodePosX - 700, Root->NodePosY, [](UEdGraphNode*) {});
	UEdGraphNode* LifeNode = AddNode(Graph, UAnimGraphNode_InterviewerLife::StaticClass(), Root->NodePosX - 420, Root->NodePosY, [](UEdGraphNode*) {});
	UEdGraphNode* Pose = AddNode(Graph, UAnimGraphNode_PoseBlendNode::StaticClass(), Root->NodePosX - 280, Root->NodePosY,
		[ArkitMappingPose](UEdGraphNode* Node) { CastChecked<UAnimGraphNode_PoseBlendNode>(Node)->Node.PoseAsset = ArkitMappingPose; });

	UEdGraphPin* AceIn = FirstPin(Ace, EGPD_Input, TEXT("Source"));
	UEdGraphPin* AceOut = FirstPin(Ace, EGPD_Output, TEXT("Pose"));
	UEdGraphPin* PoseIn = FirstPin(Pose, EGPD_Input, TEXT("SourcePose"));
	UEdGraphPin* PoseOut = FirstPin(Pose, EGPD_Output, TEXT("Pose"));
	UEdGraphPin* LifeIn = FirstPin(LifeNode, EGPD_Input, TEXT("Source"));
	UEdGraphPin* LifeOut = FirstPin(LifeNode, EGPD_Output, TEXT("Pose"));
	if (!AceIn || !AceOut || !PoseIn || !PoseOut || !LifeIn || !LifeOut)
	{
		return FString::Printf(TEXT("error: pins missing (ace in=%d out=%d, pose in=%d out=%d)"), AceIn != nullptr, AceOut != nullptr, PoseIn != nullptr, PoseOut != nullptr);
	}
	RootIn->BreakAllPinLinks();
	if (Upstream)
	{
		Upstream->MakeLinkTo(AceIn);
	}
	AceOut->MakeLinkTo(LifeIn);
	LifeOut->MakeLinkTo(PoseIn);
	PoseOut->MakeLinkTo(RootIn);

	FBlueprintEditorUtils::MarkBlueprintAsStructurallyModified(AnimBlueprint);
	FKismetEditorUtilities::CompileBlueprint(AnimBlueprint);
	AnimBlueprint->MarkPackageDirty();
	return FString::Printf(TEXT("ok: inserted (upstream=%s) status=%d"), Upstream ? *Upstream->GetOwningNode()->GetName() : TEXT("none"), (int32)AnimBlueprint->Status);
}
