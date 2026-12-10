using UnrealBuildTool;

public class Midsentence : ModuleRules
{
	public Midsentence(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "Json", "MidsentenceBridge" });
	}
}
