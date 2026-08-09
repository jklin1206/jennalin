"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

const TAPS_TO_OPEN = 3;
const TAP_WINDOW_MS = 700;

/**
 * The wordmark, which doubles as the way in to the admin area.
 *
 * Three taps on the name within a short window opens sign-in. It is deliberately
 * unlabelled: the spec wants no public admin navigation, and the owner is the
 * only person who needs it. `/admin` still works if typed directly, so this is a
 * shortcut rather than the only route in.
 */
export function SiteHeader({ name }: { name: string }) {
  const router = useRouter();
  const taps = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    router.prefetch("/admin/login");
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [router]);

  const reset = useCallback(() => {
    taps.current = 0;
    setProgress(0);
  }, []);

  const onTap = useCallback(() => {
    taps.current += 1;
    if (timer.current) clearTimeout(timer.current);

    if (taps.current >= TAPS_TO_OPEN) {
      reset();
      router.push("/admin/login");
      return;
    }

    // A faint rule grows under the name so the gesture acknowledges itself
    // instead of feeling like nothing happened.
    setProgress(taps.current / TAPS_TO_OPEN);
    timer.current = setTimeout(reset, TAP_WINDOW_MS);
  }, [reset, router]);

  return (
    <header className="site-header">
      <h1
        className="wordmark"
        onClick={onTap}
        data-armed={progress > 0 ? "true" : undefined}
      >
        {name}
        <span
          className="wordmark-rule"
          style={{ transform: `scaleX(${progress})` }}
          aria-hidden="true"
        />
      </h1>
      <p className="site-header-label">Architecture Portfolio</p>
    </header>
  );
}
