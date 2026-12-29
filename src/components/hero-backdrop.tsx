import { activeProfileId } from "@/lib/active-profile-id";
import { mountHeroBitmap } from "@/lib/scene/hero-bitmap";
import { fanartBackdrop } from "@/lib/scene/poster-bitmap";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { tmdbBackdropAtSize } from "@/lib/tmdb-backdrop-size";
import {
  firstUsableHeroBackdrop,
  isHighQualityHeroArt,
  knownHeroArtQuality,
  nextUsableHeroBackdrop,
  rememberHeroArtQuality,
} from "@/lib/hero-art-quality";

const MAX_CANDIDATES = 8;

function Layer({
  url,
  first,
  openingScene,
  fullQuality,
  fadeMs,
  onReady,
  onMeasured,
  onUnavailable,
  objectPosition = "center",
}: {
  url: string;
  first: boolean;
  openingScene: boolean;
  fullQuality: boolean;
  fadeMs: number;
  onReady: () => void;
  onMeasured: (suitable: boolean) => void;
  onUnavailable: () => void;
  objectPosition?: string;
}) {
  const lowUrl = tmdbBackdropAtSize(url, "w300");
  const highUrl = tmdbBackdropAtSize(url, fullQuality ? "original" : "w1280");
  const canBlurUp = first && lowUrl !== highUrl;
  // An original can take seconds to arrive; a sharp 1280 px copy covers the wait.
  const quickUrl = tmdbBackdropAtSize(url, "w1280");
  const showQuick = canBlurUp && fullQuality && !openingScene && quickUrl !== highUrl;
  const [quickReady, setQuickReady] = useState(false);
  const [ready, setReady] = useState(false);
  const measured = useRef(false);
  const done = (width: number, height: number) => {
    if (!measured.current) {
      measured.current = true;
      const suitable =
        isHighQualityHeroArt(width, height) ||
        // A TMDB w1280 response is intentionally capped by the user's quality setting.
        // Accept that rendition when it is close to its size ceiling and well proportioned.
        (!fullQuality &&
          highUrl !== url &&
          width >= 1200 &&
          height >= 640 &&
          width / height >= 1.45 &&
          width / height <= 2.4);
      rememberHeroArtQuality(
        url,
        suitable ? Math.max(width, 1600) : width,
        suitable ? Math.max(height, 800) : height,
      );
      onMeasured(suitable);
      setReady(true);
      onReady();
    }
  };
  // Only intercept the first visible backdrop. Neighboring slides keep
  // their native preload and the same layer through the crossfade.
  const [bitmap, setBitmap] = useState(() => openingScene && fanartBackdrop.test(highUrl));
  const host = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!bitmap || !host.current) return;
    return mountHeroBitmap(host.current, highUrl, activeProfileId(), done, () => setBitmap(false));
  }, [bitmap, highUrl]);
  const face = `absolute inset-0 h-full w-full object-cover transition-opacity ${ready ? "opacity-100" : "opacity-0"}`;
  const faceStyle = { objectPosition, transitionDuration: `${fadeMs}ms` };
  return (
    <>
      {canBlurUp && (
        <img
          src={lowUrl}
          alt=""
          aria-hidden="true"
          decoding="async"
          className="absolute inset-0 h-full w-full scale-105 object-cover blur-2xl"
        />
      )}
      {showQuick && (
        <img
          src={quickUrl}
          alt=""
          aria-hidden="true"
          decoding="async"
          onLoad={() => setQuickReady(true)}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${quickReady ? "opacity-100" : "opacity-0"}`}
          style={{ objectPosition }}
        />
      )}
      {bitmap ? (
        <span ref={host} className={face} style={faceStyle} aria-hidden="true" />
      ) : (
        <img
          src={highUrl}
          alt=""
          decoding="async"
          fetchPriority="high"
          ref={(el) => {
            if (el?.complete && el.naturalWidth > 0) done(el.naturalWidth, el.naturalHeight);
          }}
          onLoad={(event) =>
            done(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)
          }
          onError={() => {
            rememberHeroArtQuality(url, 0, 0);
            onUnavailable();
          }}
          className={face}
          style={faceStyle}
        />
      )}
    </>
  );
}

export function HeroBackdrop({
  url,
  fallbacks = [],
  fullQuality = false,
  cycling = false,
  openingScene = false,
  objectPosition,
}: {
  url: string;
  fallbacks?: string[];
  fullQuality?: boolean;
  cycling?: boolean;
  openingScene?: boolean;
  objectPosition?: string;
}) {
  const candidates = useMemo(() => {
    // The carousel controls the selection even when the previous slide is still in the pool.
    if (cycling) return [url];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const candidate of [url, ...fallbacks]) {
      if (!candidate || seen.has(candidate)) continue;
      seen.add(candidate);
      list.push(candidate);
    }
    return list.slice(0, MAX_CANDIDATES);
  }, [url, fallbacks, cycling]);
  const candidateKey = candidates.join("\n");
  const [chosen, setChosen] = useState(() => firstUsableHeroBackdrop(candidates) ?? url);
  const [layers, setLayers] = useState([{ id: 0, url: chosen, ready: false }]);
  const nextId = useRef(1);

  useEffect(() => {
    setChosen((current) =>
      candidates.includes(current) && knownHeroArtQuality(current) !== false
        ? current
        : (firstUsableHeroBackdrop(candidates) ?? candidates[0] ?? url),
    );
  }, [candidateKey]);

  useEffect(() => {
    const id = nextId.current++;
    setLayers((prev) => {
      if (prev[prev.length - 1]?.url === chosen) return prev;
      // Discard stalled slides on rotation, keeping the first layer's preview and visible art.
      const keep = cycling ? prev.filter((layer) => layer.id === 0 || layer.ready) : prev;
      return [...keep, { id, url: chosen, ready: false }];
    });
  }, [chosen, cycling]);

  const advance = useCallback(
    (from: string) => {
      setChosen((current) =>
        current === from ? (nextUsableHeroBackdrop(candidates, current) ?? current) : current,
      );
    },
    [candidateKey],
  );

  const settling = useRef(new Set<number>());
  useEffect(() => {
    const timers = settling.current;
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, []);
  const fadeMs = cycling ? 1200 : 700;
  const settle = (id: number) => {
    if (id === 0) return;
    setLayers((prev) => prev.map((layer) => (layer.id === id ? { ...layer, ready: true } : layer)));
    const timer = window.setTimeout(() => {
      settling.current.delete(timer);
      setLayers((prev) => {
        const index = prev.findIndex((layer) => layer.id === id);
        return index > 0 ? prev.slice(index) : prev;
      });
    }, fadeMs + 50);
    settling.current.add(timer);
  };
  if (candidates.length === 0) return null;
  return (
    <>
      {layers.map((layer) => (
        <Layer
          key={`${layer.id}:${fullQuality}`}
          url={layer.url}
          first={layer.id === 0}
          openingScene={openingScene}
          fullQuality={fullQuality}
          fadeMs={fadeMs}
          onReady={() => settle(layer.id)}
          onMeasured={(suitable) => {
            if (!suitable) advance(layer.url);
          }}
          onUnavailable={() => advance(layer.url)}
          objectPosition={objectPosition}
        />
      ))}
    </>
  );
}
