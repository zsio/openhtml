import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Site } from "../../shared/types";
import { captureCover } from "../cover";

// Shared by the compact list, protected pages and unavailable screenshots.
const scenes = ["alps", "dunes", "mill", "dusk", "orchard", "moon", "sail", "lake"] as const;

export function SiteArt({ slug }: { slug: string }) {
  let key = 2166136261;
  for (const letter of slug) key = Math.imul(key ^ letter.charCodeAt(0), 16777619);
  return (
    <svg aria-hidden="true" viewBox="0 0 240 100" preserveAspectRatio="xMidYMid slice">
      <use href={`/prints.svg#${scenes[(key >>> 8) % scenes.length]}`} />
    </svg>
  );
}

export function GalleryCover({ site }: { site: Site }) {
  const frame = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting), {
      rootMargin: "240px",
    });
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={frame} className="site-art">
      {site.protected || site.suspended ? (
        <SiteArt slug={site.slug} />
      ) : (
        visible && <Screenshot site={site} />
      )}
    </span>
  );
}

function Screenshot({ site }: { site: Site }) {
  const { data, isPending } = useQuery({
    queryKey: ["cover", site.site_id, site.current_version_id],
    queryFn: ({ signal }) => captureCover(site, signal),
    staleTime: Infinity,
    gcTime: 60000,
  });
  if (isPending) return null;
  return data ? <img alt="" src={data} /> : <SiteArt slug={site.slug} />;
}
