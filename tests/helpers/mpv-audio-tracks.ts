import type { TrackInfo } from "../../src/lib/player/bridge.ts";

const CODEC_DESCRIPTIONS: Record<string, string> = {
  aac: "AAC (Advanced Audio Coding)",
  ac3: "ATSC A/52A (AC-3)",
  eac3: "ATSC A/52B (AC-3, E-AC-3)",
  dts: "DCA (DTS Coherent Acoustics)",
};

export type MpvAudioTrackInput = {
  id: string;
  lang?: string;
  title?: string;
  /** Raw mpv `codec` tag, e.g. aac, ac3, eac3, dts. */
  codec: string;
  channels?: string;
  channelCount?: number;
  selected?: boolean;
  /** Warm tracks have decoder descriptions and resolved channel layouts. */
  warm?: boolean;
};

/**
 * Mirrors parseTracks in src/lib/player/mpv.ts: mpv composes the label from
 * title || lang || "audio <id>" plus the codec description and channel layout,
 * keeps `title` only when the file has a real track title, and reports
 * unknownN / short codec before that track's decoder has started.
 */
export function mpvAudioTrack(input: MpvAudioTrackInput): TrackInfo {
  const warm = input.warm === true;
  const raw = input.codec.toLowerCase();
  const codecDesc = warm ? (CODEC_DESCRIPTIONS[raw] ?? input.codec) : input.codec;
  const codec = codecDesc.toUpperCase();
  const channels = warm
    ? input.channels
    : input.channelCount != null
      ? `unknown${input.channelCount}`
      : input.channels;
  const base = input.title || input.lang || `audio ${input.id}`;
  const tags = [codec];
  if (channels) tags.push(channels);
  return {
    id: input.id,
    label: `${base} · ${tags.join(" · ")}`,
    lang: input.lang,
    kind: "audio",
    selected: input.selected === true,
    codec,
    codecTag: input.codec,
    channels,
    channelCount: input.channelCount,
    title: input.title,
  };
}
