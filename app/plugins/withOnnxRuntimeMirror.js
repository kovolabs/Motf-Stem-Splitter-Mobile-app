const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('@expo/config-plugins');

const POD_LINE =
  "  pod 'onnxruntime-c', :podspec => '../onnxruntime-c-mirror.podspec.json'\n";
const MARKER = 'onnxruntime-c-mirror.podspec.json';

/**
 * The official onnxruntime-c pod archive host is unreachable in this build
 * environment. This plugin injects a local podspec that points at a GitHub
 * mirror whose archive contents match the official ONNX Runtime 1.30.0 pod.
 */
function withOnnxRuntimeMirror(config) {
  return withDangerousMod(config, [
    'ios',
    async (modConfig) => {
      const podfilePath = path.join(
        modConfig.modRequest.platformProjectRoot,
        'Podfile'
      );
      let contents = fs.readFileSync(podfilePath, 'utf8');
      if (contents.includes(MARKER)) return modConfig;

      const targetMatcher = /(target\s+'[^']+'\s+do\s*\n)/;
      if (!targetMatcher.test(contents)) {
        throw new Error(
          'withOnnxRuntimeMirror: could not find an iOS target in Podfile'
        );
      }
      contents = contents.replace(targetMatcher, `$1${POD_LINE}`);
      fs.writeFileSync(podfilePath, contents);
      return modConfig;
    },
  ]);
}

module.exports = withOnnxRuntimeMirror;
