"use client";

import React, { useEffect, useId } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "use-intl/react";
import { Button, Sheet } from "@/components/ui";
import { Icon } from "@/components/ui/icons/Icon";
import { t } from "@/i18n/runtime";
import type { DeviceTier } from "@/lib/render/device-tier";

export interface TierOfferNoticeProps {
  current: DeviceTier;
  next: DeviceTier;
  onSwitch: () => void;
  onKeep: () => void;
}

const tierName = (tier: DeviceTier) => t(`settings.rows.quality.options.${tier}`);

/**
 * A player who chose their own preset, on a PC that drove it with room to spare (render/device-tier.ts): one quiet card
 * in the title menu offering the next preset up, once per preset. Nothing underneath is blocked; Esc keeps theirs
 */
export function TierOfferNotice({ current, next, onSwitch, onKeep }: TierOfferNoticeProps) {
  const tx = useTranslations("menu.browserAdvice");
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onKeep();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onKeep]);

  if (typeof document === "undefined") return null;
  const names = { current: tierName(current), next: tierName(next) };
  return createPortal(
    <div className="lc-ui-zoom pointer-events-none fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(env(safe-area-inset-bottom,0px)+4.5rem)] left-[max(1rem,env(safe-area-inset-left))] z-(--z-lc-notice) mx-auto flex w-fit max-w-[min(34rem,calc(100%-2rem))] justify-center">
      <Sheet
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="lc-toast-in pointer-events-auto flex flex-col gap-4 bg-lc-carbon/95 p-5"
      >
        <div className="flex items-start gap-3">
          <span aria-hidden className="mt-px inline-flex shrink-0 text-lc-fog [&_svg]:size-5">
            <Icon name="graphics" size="md" />
          </span>
          <div className="flex min-w-0 flex-col gap-2">
            <h2 id={titleId} className="lc-h3 m-0 text-[17px]">
              {tx("tierOfferTitle")}
            </h2>
            <p id={bodyId} className="lc-body m-0 text-[14px]">
              {tx("tierOfferBody", names)}
            </p>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={onKeep}>
            {tx("tierOfferKeep")}
          </Button>
          <Button variant="primary" size="sm" onClick={onSwitch}>
            {tx("tierOfferSwitch", names)}
          </Button>
        </div>
      </Sheet>
    </div>,
    document.body,
  );
}
