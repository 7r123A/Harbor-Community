import assert from "node:assert/strict";
import test from "node:test";
import {
  audioCodecKey,
  playbackAudioChoice,
  rememberedAudioChoice,
  selectPlaybackAudio,
  selectRememberedAudio,
} from "../src/lib/player/audio-choice.ts";
import { mpvAudioTrack } from "./helpers/mpv-audio-tracks.ts";
import { mpvBridgeHarness } from "./helpers/mpv-bridge-harness.ts";

const english51 = (selected = false, warm = false) =>
  mpvAudioTrack({
    id: "1",
    lang: "eng",
    title: "English",
    codec: "ac3",
    channels: "5.1",
    channelCount: 6,
    selected,
    warm,
  });
const englishStereo = (selected = true, warm = false, title: string | undefined = "English") =>
  mpvAudioTrack({
    id: "2",
    lang: "eng",
    title,
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected,
    warm,
  });

test("mpv-shaped fixtures mirror parseTracks: composed labels, title only when present, short codec before decoding", () => {
  const cold = englishStereo(true, false);
  assert.equal(cold.title, "English");
  assert.equal(cold.label, "English · AAC · unknown2");
  assert.equal(cold.codec, "AAC");
  assert.equal(cold.codecTag, "aac");
  assert.equal(cold.channels, "unknown2");
  const warm = englishStereo(true, true);
  assert.equal(warm.label, "English · AAC (ADVANCED AUDIO CODING) · stereo");
  assert.equal(warm.codec, "AAC (ADVANCED AUDIO CODING)");
  assert.equal(warm.codecTag, "aac");
  assert.equal(warm.channels, "stereo");
  const untitled = mpvAudioTrack({
    id: "3",
    lang: "eng",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  assert.equal(untitled.title, undefined);
  assert.equal(untitled.label, "eng · AAC · unknown2");
});

test("cold saved track matches the same stereo track after decoders warm up", () => {
  const coldSnapshot = [english51(true, false), englishStereo(false, false)];
  const saved = rememberedAudioChoice(coldSnapshot[1]);
  assert.equal(
    selectRememberedAudio([english51(true, false), englishStereo(false, false)], saved)?.id,
    "2",
  );
  assert.equal(
    selectRememberedAudio([english51(true, true), englishStereo(false, true)], saved)?.id,
    "2",
  );
});

test("untitled tracks match by language and format, never by mpv's composed label or id", () => {
  const saved = rememberedAudioChoice(
    mpvAudioTrack({ id: "2", lang: "eng", codec: "aac", channels: "stereo", channelCount: 2 }),
  );
  assert.equal(saved.title, undefined);
  const cold = [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: true,
    }),
    mpvAudioTrack({ id: "2", lang: "eng", codec: "aac", channels: "stereo", channelCount: 2 }),
  ];
  assert.equal(selectRememberedAudio(cold, saved)?.id, "2");
  const warm = [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: true,
      warm: true,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "eng",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      warm: true,
    }),
  ];
  assert.equal(selectRememberedAudio(warm, saved)?.id, "2");

  // Untagged, untitled tracks have labels like "audio 2 · AAC · unknown2"; two dubs remain ambiguous.
  const untagged = [
    mpvAudioTrack({ id: "1", codec: "aac", channels: "stereo", channelCount: 2, selected: true }),
    mpvAudioTrack({ id: "2", codec: "aac", channels: "stereo", channelCount: 2 }),
  ];
  const savedUntagged = rememberedAudioChoice(untagged[1]);
  assert.equal(savedUntagged.title, undefined);
  assert.equal(selectRememberedAudio(untagged, savedUntagged), null);

  // Even an exact codec/shape match must not pick one of two same-named untagged dubs.
  const commentary = mpvAudioTrack({
    id: "2",
    lang: "und",
    title: "Commentary",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
  });
  const savedCommentary = rememberedAudioChoice(commentary);
  const ambiguousCommentary = [
    mpvAudioTrack({
      id: "2",
      lang: "und",
      title: "Commentary",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      warm: true,
    }),
    mpvAudioTrack({
      id: "3",
      lang: "und",
      title: "Commentary",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      warm: true,
    }),
  ];
  assert.equal(selectRememberedAudio(ambiguousCommentary, savedCommentary), null);
});

test("AC-3, E-AC-3 and DTS keep their short codec identity after mpv adds decoder descriptions", () => {
  assert.equal(audioCodecKey({ codec: "ac3" }), "ac3");
  assert.equal(audioCodecKey({ codec: "ATSC A/52A (AC-3)" }), "ac3");
  assert.equal(audioCodecKey({ codec: "ATSC A/52B (AC-3, E-AC-3)" }), "eac3");
  assert.equal(audioCodecKey({ codec: "E-AC-3" }), "eac3");
  assert.equal(audioCodecKey({ codec: "DD+" }), "eac3");
  assert.equal(audioCodecKey({ codec: "DD" }), "ac3");
  assert.equal(audioCodecKey({ codecTag: "dd" }), "ac3");
  assert.equal(audioCodecKey({ codec: "DCA (DTS Coherent Acoustics)" }), "dts");
  assert.equal(audioCodecKey({ codecTag: "dca" }), "dts");
  assert.equal(audioCodecKey({ codecTag: "dts-hd ma" }), "dts");
  assert.equal(audioCodecKey({ codecTag: "pcm_s16le" }), "pcm");
  assert.equal(audioCodecKey({ codec: "PCM" }), "pcm");
  assert.equal(audioCodecKey({ codec: "AAC (ADVANCED AUDIO CODING)" }), "aac");

  for (const codec of ["ac3", "eac3", "dts"]) {
    const otherCodec = codec === "ac3" ? "aac" : "ac3";
    const savedTrack = mpvAudioTrack({
      id: "2",
      lang: "eng",
      title: "English",
      codec,
      channels: "5.1",
      channelCount: 6,
    });
    const saved = rememberedAudioChoice(savedTrack);
    const next = [
      mpvAudioTrack({
        id: "1",
        lang: "eng",
        title: "English",
        codec: otherCodec,
        channels: "5.1",
        channelCount: 6,
        selected: true,
        warm: true,
      }),
      mpvAudioTrack({
        id: "2",
        lang: "eng",
        title: "English",
        codec,
        channels: "5.1",
        channelCount: 6,
        selected: false,
        warm: true,
      }),
    ];
    assert.equal(selectRememberedAudio(next, saved)?.id, "2", codec);
  }
});

test("format-only labels are generic, while real names and numbered studios stay distinct", () => {
  const formatTitles = [
    "English 5.1",
    "Surround 5.1",
    "Stereo",
    "English Stereo",
    "DD+ 5.1",
    "English (US)",
    "AC-3 5.1",
    "E-AC-3 5.1",
    "DTS-HD MA 7.1",
    "MPEG-2 Audio",
    "English Vorbis",
  ];
  for (const title of formatTitles) {
    const savedTrack = mpvAudioTrack({
      id: "2",
      lang: "eng",
      title,
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    });
    const saved = rememberedAudioChoice(savedTrack);
    const next = [
      mpvAudioTrack({
        id: "1",
        lang: "eng",
        title: "English 5.1",
        codec: "ac3",
        channels: "5.1",
        channelCount: 6,
        selected: true,
        warm: true,
      }),
      mpvAudioTrack({
        id: "2",
        lang: "eng",
        title: "Surround",
        codec: "aac",
        channels: "stereo",
        channelCount: 2,
        warm: true,
      }),
    ];
    assert.equal(selectRememberedAudio(next, saved)?.id, "2", title);
  }

  const studio1 = rememberedAudioChoice(
    mpvAudioTrack({
      id: "2",
      lang: "rus",
      title: "Studio 1",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
  );
  const studios = [
    mpvAudioTrack({
      id: "1",
      lang: "rus",
      title: "Studio 2",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      selected: true,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "rus",
      title: "Studio 1",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
    mpvAudioTrack({
      id: "3",
      lang: "rus",
      title: "Studio X",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
    mpvAudioTrack({
      id: "4",
      lang: "rus",
      title: "Studio MA",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
  ];
  assert.equal(selectRememberedAudio(studios, studio1)?.id, "2");
  assert.equal(
    selectRememberedAudio([studios[0]], studio1),
    null,
    "Studio 1 must not match Studio 2 through the shared word",
  );
  assert.equal(
    selectRememberedAudio(
      [studios[2]],
      rememberedAudioChoice(
        mpvAudioTrack({
          id: "4",
          lang: "rus",
          title: "Studio MA",
          codec: "aac",
          channels: "stereo",
          channelCount: 2,
        }),
      ),
    ),
    null,
    "Studio MA must not match Studio X through the shared word",
  );
});

test("a distinctive title matches across a bare language tag but not across conflicting regions", () => {
  const saved = {
    ...rememberedAudioChoice(
      mpvAudioTrack({
        id: "2",
        lang: "es-419",
        title: "Latino",
        codec: "aac",
        channels: "stereo",
        channelCount: 2,
      }),
    ),
  };
  const bare = [
    mpvAudioTrack({
      id: "1",
      lang: "spa",
      title: "Castellano",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      selected: true,
      warm: true,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "spa",
      title: "Latino",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      warm: true,
    }),
  ];
  assert.equal(selectRememberedAudio(bare, saved)?.id, "2");
  // es-MX folds into es-419, so those regional tags stay compatible too.
  const latam = [
    mpvAudioTrack({
      id: "4",
      lang: "es-419",
      title: "Latino",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      warm: true,
    }),
  ];
  assert.equal(selectRememberedAudio(latam, { ...saved, lang: "es-MX" })?.id, "4");
  const spanish = [
    mpvAudioTrack({
      id: "5",
      lang: "es-ES",
      title: "Latino",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      warm: true,
    }),
  ];
  assert.equal(selectRememberedAudio(spanish, saved), null);
  const conflicting = [
    mpvAudioTrack({
      id: "3",
      lang: "pt-PT",
      title: "Latino",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      selected: true,
      warm: true,
    }),
  ];
  assert.equal(selectRememberedAudio(conflicting, { ...saved, lang: "pt-BR" }), null);
});

test("format-based fallback never crosses explicitly conflicting regions", () => {
  const saved = rememberedAudioChoice(
    mpvAudioTrack({
      id: "1",
      lang: "en-GB",
      title: "English",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
  );
  const american = mpvAudioTrack({
    id: "2",
    lang: "en-US",
    title: "English",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
    warm: true,
  });
  const britishOtherShape = mpvAudioTrack({
    id: "1",
    lang: "en-GB",
    title: "English",
    codec: "ac3",
    channels: "5.1",
    channelCount: 6,
    warm: true,
  });
  assert.equal(selectRememberedAudio([britishOtherShape, american], saved), null);
  const britishMatch = mpvAudioTrack({
    id: "3",
    lang: "en-GB",
    title: "English",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    warm: true,
  });
  assert.equal(selectRememberedAudio([britishOtherShape, american, britishMatch], saved)?.id, "3");
});

test("a language token inside a studio name does not collapse different studios", () => {
  const saved = rememberedAudioChoice(
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      title: "English Studio FR",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
  );
  const german = mpvAudioTrack({
    id: "2",
    lang: "eng",
    title: "English Studio DE",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  assert.equal(selectRememberedAudio([german], saved), null);
  const french = mpvAudioTrack({
    id: "3",
    lang: "eng",
    title: "English Studio FR",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
  });
  assert.equal(selectRememberedAudio([german, french], saved)?.id, "3");
  // A region word that is not a language qualifier also remains part of the name.
  const usStudio = rememberedAudioChoice({ ...saved, title: "English Studio US" });
  const frStudio = { ...french, id: "4", title: "English Studio FR" };
  assert.equal(selectRememberedAudio([frStudio], usStudio), null);
});

test("an exact session choice for an untitled track survives decoder enrichment", () => {
  const cold = mpvAudioTrack({
    id: "2",
    lang: "eng",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
  });
  const saved = playbackAudioChoice(cold);
  assert.equal(saved.title, "eng · AAC · unknown2");
  assert.equal(saved.codecTag, "aac");
  const warm = [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: true,
      warm: true,
    }),
    mpvAudioTrack({
      id: "2",
      lang: "eng",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
      warm: true,
    }),
  ];
  assert.equal(warm[1].title, undefined);
  assert.equal(selectPlaybackAudio(warm, saved)?.id, "2");

  // A real title on another track is not the original untitled track.
  const titled = {
    ...warm[1],
    title: "Director Commentary",
    label: "Director Commentary · AAC · stereo",
  };
  assert.equal(selectPlaybackAudio([titled], saved), null);

  // Untagged untitled tracks have no distinctive title and must not fall back to mpv's id.
  const untaggedCold = mpvAudioTrack({
    id: "1",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
  });
  const untaggedSaved = playbackAudioChoice(untaggedCold);
  assert.equal(untaggedSaved.title, "audio 1 · AAC · unknown2");
  const untaggedWarm = [
    mpvAudioTrack({ id: "1", codec: "aac", channels: "stereo", channelCount: 2, warm: true }),
    mpvAudioTrack({ id: "2", codec: "aac", channels: "stereo", channelCount: 2, warm: true }),
  ];
  assert.equal(selectPlaybackAudio(untaggedWarm, untaggedSaved), null);
});

test("production parseTracks exposes the short codecTag, keeps real titles, and composes cold/warm labels", async () => {
  const h = mpvBridgeHarness();
  try {
    await h.bridge.load({ url: "https://media.example/audio.mkv" });
    h.emit("track-list", [
      {
        type: "audio",
        id: 1,
        lang: "eng",
        codec: "aac",
        "demux-channels": "unknown2",
        "demux-channel-count": 2,
        selected: true,
      },
      {
        type: "audio",
        id: 2,
        lang: "eng",
        title: "English",
        codec: "eac3",
        "codec-desc": "ATSC A/52B (AC-3, E-AC-3)",
        "demux-channels": "5.1",
        "demux-channel-count": 6,
        selected: false,
      },
    ]);
    const audio = h.snapshot().audioTracks;
    assert.equal(audio.length, 2);
    const cold = audio[0];
    assert.equal(cold.title, undefined);
    assert.equal(cold.label, "eng · AAC · unknown2");
    assert.equal(cold.codec, "AAC");
    assert.equal(cold.codecTag, "aac");
    assert.equal(cold.channels, "unknown2");
    assert.equal(cold.channelCount, 2);
    const warm = audio[1];
    assert.equal(warm.title, "English");
    assert.equal(warm.label, "English · ATSC A/52B (AC-3, E-AC-3) · 5.1");
    assert.equal(warm.codec, "ATSC A/52B (AC-3, E-AC-3)");
    assert.equal(warm.codecTag, "eac3");
    assert.equal(audioCodecKey(warm), "eac3");
    assert.equal(
      selectRememberedAudio(audio, {
        id: "1",
        lang: "eng",
        title: "English",
        codec: "eac3",
      })?.id,
      "2",
    );
  } finally {
    await h.bridge.destroy();
  }
});

test("untagged regional dubs keep their region identity in per-show memory", () => {
  const saved = rememberedAudioChoice(
    mpvAudioTrack({
      id: "1",
      lang: "und",
      title: "English (US) Dub",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
  );
  const uk = mpvAudioTrack({
    id: "2",
    lang: "und",
    title: "English (UK) Dub",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  assert.equal(selectRememberedAudio([uk], saved), null);
  const us = mpvAudioTrack({
    id: "3",
    lang: "und",
    title: "English (US) Dub",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
  });
  assert.equal(selectRememberedAudio([uk, us], saved)?.id, "3");
});

test("region qualifier removal is positional inside studio names", () => {
  const saved = rememberedAudioChoice(
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      title: "English (US) Studio US",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
  );
  const withoutStudioUS = mpvAudioTrack({
    id: "2",
    lang: "eng",
    title: "English (US) Studio",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  assert.equal(selectRememberedAudio([withoutStudioUS], saved), null);
  const exact = mpvAudioTrack({
    id: "3",
    lang: "eng",
    title: "English (US) Studio US",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
  });
  assert.equal(selectRememberedAudio([withoutStudioUS, exact], saved)?.id, "3");
});

test("plain regional titles keep named regions for tagged and untagged tracks", () => {
  const latam = rememberedAudioChoice(
    mpvAudioTrack({
      id: "1",
      lang: "spa",
      title: "Spanish (Latin America)",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
  );
  const spain = mpvAudioTrack({
    id: "2",
    lang: "spa",
    title: "Spanish (Spain)",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  assert.equal(selectRememberedAudio([spain], latam), null);
  const latamNext = mpvAudioTrack({
    id: "3",
    lang: "spa",
    title: "Spanish (Latin America)",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
  });
  assert.equal(selectRememberedAudio([spain, latamNext], latam)?.id, "3");

  const brazil = rememberedAudioChoice(
    mpvAudioTrack({
      id: "1",
      lang: "por",
      title: "Portuguese (Brazil)",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
  );
  const portugal = mpvAudioTrack({
    id: "4",
    lang: "por",
    title: "Portuguese (Portugal)",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  assert.equal(selectRememberedAudio([portugal], brazil), null);
  const brazilNext = mpvAudioTrack({
    id: "5",
    lang: "por",
    title: "Portuguese (Brazil)",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
  });
  assert.equal(selectRememberedAudio([portugal, brazilNext], brazil)?.id, "5");

  const latamDub = rememberedAudioChoice(
    mpvAudioTrack({
      id: "1",
      lang: "spa",
      title: "Spanish (Latin America) Dub",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
  );
  const spainDub = mpvAudioTrack({
    id: "6",
    lang: "spa",
    title: "Spanish (Spain) Dub",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  assert.equal(selectRememberedAudio([spainDub], latamDub), null);
  assert.equal(
    selectRememberedAudio(
      [spainDub, { ...spainDub, id: "7", title: "Spanish (Latin America) Dub" }],
      latamDub,
    )?.id,
    "7",
  );

  const untaggedLatam = rememberedAudioChoice(
    mpvAudioTrack({
      id: "1",
      lang: "und",
      title: "Spanish (Latin America)",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
  );
  const untaggedSpain = mpvAudioTrack({
    id: "8",
    lang: "und",
    title: "Spanish (Spain)",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  assert.equal(selectRememberedAudio([untaggedSpain], untaggedLatam), null);
});

test("Audio Description is a real title, not a composed format tag", () => {
  const saved = rememberedAudioChoice(
    mpvAudioTrack({
      id: "2",
      lang: "eng",
      title: "English · Audio Description",
      codec: "aac",
      channels: "stereo",
      channelCount: 2,
    }),
  );
  const plain = mpvAudioTrack({
    id: "1",
    lang: "eng",
    title: "English",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
    selected: true,
  });
  const description = mpvAudioTrack({
    id: "3",
    lang: "eng",
    title: "English · Audio Description",
    codec: "aac",
    channels: "stereo",
    channelCount: 2,
  });
  assert.equal(selectRememberedAudio([plain, description], saved)?.id, "3");
  assert.equal(
    selectPlaybackAudio([plain, description], playbackAudioChoice(description))?.id,
    "3",
  );
});

test("untitled FLAC and Opus tracks keep their long codec descriptions as composed labels", () => {
  for (const [codec, label] of [
    ["flac", "eng · FLAC (FREE LOSSLESS AUDIO CODEC) · stereo"],
    ["opus", "eng · OPUS (OPUS INTERACTIVE AUDIO CODEC) · stereo"],
  ] as const) {
    const saved = {
      id: "2",
      lang: "eng",
      title: label,
      codec,
      channels: "stereo",
      channelCount: 2,
    };
    const next = [
      mpvAudioTrack({
        id: "5",
        lang: "eng",
        codec,
        channels: "stereo",
        channelCount: 2,
        warm: true,
      }),
    ];
    assert.equal(selectRememberedAudio(next, saved)?.id, "5", codec);
    assert.equal(selectPlaybackAudio(next, saved)?.id, "5", codec);
  }
});

test("legacy composed labels are treated as generic titles, and known layouts still differ in exact matching", () => {
  const legacy = {
    id: "2",
    lang: "eng",
    title: "eng · AAC (ADVANCED AUDIO CODING) · stereo",
    codec: "AAC (ADVANCED AUDIO CODING)",
    channels: "stereo",
    channelCount: 2,
  };
  const next = [
    mpvAudioTrack({
      id: "1",
      lang: "eng",
      codec: "ac3",
      channels: "5.1",
      channelCount: 6,
      selected: true,
    }),
    mpvAudioTrack({ id: "2", lang: "eng", codec: "aac", channels: "stereo", channelCount: 2 }),
  ];
  assert.equal(selectRememberedAudio(next, legacy)?.id, "2");

  const sided = { ...englishStereo(true, true), channels: "5.1(side)", channelCount: 6 };
  const base = { ...englishStereo(true, true), channels: "5.1", channelCount: 6 };
  assert.equal(
    selectPlaybackAudio([sided], playbackAudioChoice(base)),
    null,
    "two known but different layouts are not exact matches",
  );
  assert.equal(
    selectPlaybackAudio([{ ...base, channels: undefined }], playbackAudioChoice(base))?.id,
    "2",
  );
});
