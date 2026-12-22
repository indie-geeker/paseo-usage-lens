import { scanAgy, AGY_PROVIDER } from "./agy";
import { scanClaude, CLAUDE_PROVIDER } from "./claude";
import { scanCodebuddy, CODEBUDDY_PROVIDER } from "./codebuddy";
import { scanCodex, CODEX_PROVIDER } from "./codex";
import { scanMuse, MUSE_PROVIDER } from "./muse";
import { scanOpenCode, OPENCODE_PROVIDER } from "./opencode";
import { scanOmp, scanPi, OMP_PROVIDER, PI_PROVIDER } from "./pi";
import type { ProviderScanResult, ScanRunContext } from "./types";

export const SCANNER_REGISTRY: Readonly<
  Record<string, (ctx: ScanRunContext) => Promise<ProviderScanResult>>
> = {
  [CLAUDE_PROVIDER]: scanClaude,
  [CODEX_PROVIDER]: scanCodex,
  [AGY_PROVIDER]: scanAgy,
  [PI_PROVIDER]: scanPi,
  [OMP_PROVIDER]: scanOmp,
  [OPENCODE_PROVIDER]: scanOpenCode,
  [MUSE_PROVIDER]: scanMuse,
  [CODEBUDDY_PROVIDER]: scanCodebuddy,
};

export async function runAllScanners(
  ctx: ScanRunContext,
  enabledProviders: readonly string[],
): Promise<ProviderScanResult[]> {
  const enabled = new Set(enabledProviders);
  const targets = Object.entries(SCANNER_REGISTRY).filter(([id]) => enabled.has(id));
  const results: ProviderScanResult[] = [];
  let done = 0;
  for (const [id, runner] of targets) {
    if (ctx.shouldStop()) break;
    ctx.onProgress?.(done, targets.length);
    try {
      results.push(await runner(ctx));
    } catch (err) {
      results.push({
        provider: id,
        filesScanned: 0,
        rowsUpserted: 0,
        errors: [{ source: id, message: err instanceof Error ? err.message : String(err) }],
      });
    }
    done += 1;
    ctx.onProgress?.(done, targets.length);
  }
  return results;
}
