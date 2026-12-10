using UnrealBuildTool;

public class MidsentenceTarget : TargetRules
{
	public MidsentenceTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.Add("Midsentence");
	}
}
