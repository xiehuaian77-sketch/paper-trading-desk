import { VOLUME_EXIT } from "../shared/constants.js";

export interface VolumeExitInput {
  volume6h: number | null;
  volume24h: number | null;
  dataStopped: boolean;
  /** Retries already spent waiting for volume data to come back. */
  priorDataRetries: number;
}

export interface VolumeExit {
  close: boolean;
  retries: number;
  reason: string;
}

/**
 * Exit on a number. Volume over the last 6 hours below 20% of trailing 24h volume
 * closes the position in full. If the data stops, retry twice, then close anyway.
 * This does not read a model.
 */
export function volumeExit(input: VolumeExitInput): VolumeExit {
  if (input.dataStopped || input.volume6h == null || input.volume24h == null) {
    const retries = input.priorDataRetries + 1;
    if (input.priorDataRetries >= VOLUME_EXIT.dataRetries) {
      return { close: true, retries: input.priorDataRetries, reason: "data_stopped_after_retries" };
    }
    return { close: false, retries, reason: "data_retry" };
  }
  if (input.volume24h > 0 && input.volume6h < VOLUME_EXIT.paceFraction * input.volume24h) {
    return { close: true, retries: 0, reason: "volume_below_pace" };
  }
  return { close: false, retries: 0, reason: "volume_ok" };
}
