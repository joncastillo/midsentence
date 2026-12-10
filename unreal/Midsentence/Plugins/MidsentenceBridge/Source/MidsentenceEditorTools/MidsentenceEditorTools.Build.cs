using UnrealBuildTool;

// Editor-only helpers called from unreal/scripts/*.py: Python cannot edit animation graphs, so the Audio2Face node is inserted here.
public class MidsentenceEditorTools : ModuleRules
{
	public MidsentenceEditorTools(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "AnimGraph", "MidsentenceBridge" });
		PrivateDependencyModuleNames.AddRange(new[] { "UnrealEd", "AnimGraph", "AnimGraphRuntime", "BlueprintGraph", "Kismet" });
	}
}
