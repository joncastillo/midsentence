using UnrealBuildTool;

public class MidsentenceEditorTarget : TargetRules
{
	public MidsentenceEditorTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Editor;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.Add("Midsentence");
	}
}
