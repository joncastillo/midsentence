using System.IO;
using UnrealBuildTool;

public class MidsentenceBridge : ModuleRules
{
	public MidsentenceBridge(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "Json" });
		PrivateDependencyModuleNames.AddRange(new[] { "Sockets", "Networking", "RHI", "AudioMixer" });

		// NVIDIA ACE (Audio2Face-3D) is optional: when the plugin is present in the project, speech goes through it
		// and it drives both the face and the audio playback. Without it, audio plays through a procedural wave.
		string AcePlugin = Path.Combine(PluginDirectory, "..", "NV_ACE_Reference");
		bool bHasAce = Directory.Exists(AcePlugin);
		PublicDefinitions.Add("WITH_ACE=" + (bHasAce ? "1" : "0"));
		if (bHasAce)
		{
			PrivateDependencyModuleNames.AddRange(new[] { "ACERuntime", "ACECore" });
		}
	}
}
