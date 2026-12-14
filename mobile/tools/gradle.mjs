// Runs the Android Gradle wrapper with the given tasks, from any OS. npm runs scripts in cmd.exe on Windows, where a
// bare "gradlew" is not found when the current folder is left out of the command search; elsewhere it is "./gradlew".
// Usage: node tools/gradle.mjs assembleDebug
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const win = process.platform === 'win32';
const run = spawnSync(win ? '.\\gradlew.bat' : './gradlew', process.argv.slice(2), {
  cwd: fileURLToPath(new URL('../android/', import.meta.url)), stdio: 'inherit', shell: win, // a .bat file needs a shell
});
process.exit(run.status ?? 1);
