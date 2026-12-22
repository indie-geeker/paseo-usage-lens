import type { StudioStore } from "../sqlite";

export interface ScanErrorItem {
  source: string;
  message: string;
}

export interface ProviderScanResult {
  provider: string;
  filesScanned: number;
  rowsUpserted: number;
  errors: ScanErrorItem[];
}

export interface ScanRunContext {
  store: StudioStore;
  env: NodeJS.ProcessEnv;
  fullRescan: boolean;
  shouldStop: () => boolean;
  onProgress?: (done: number, total: number) => void;
}
