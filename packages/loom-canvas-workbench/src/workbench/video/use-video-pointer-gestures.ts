import React from "react";
import type { VideoPointerGesture } from "./video-node-helpers";
import { VIDEO_DRAG_CANCEL_DISTANCE } from "./video-node-helpers";

export function useVideoPointerGestures(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  setPlaybackRequested: (playing: boolean) => void,
) {
  const videoGestureRef = React.useRef<VideoPointerGesture | null>(null);
  const suppressMediaClickRef = React.useRef(false);

  const handleVideoPointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.isPrimary === false) return;
    videoGestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
  }, []);

  const handleVideoPointerMove = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = videoGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId || gesture.moved) return;
    gesture.moved =
      Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) >
      VIDEO_DRAG_CANCEL_DISTANCE;
  }, []);

  const finishVideoPointer = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = videoGestureRef.current;
    if (gesture?.pointerId === event.pointerId && gesture.moved) {
      suppressMediaClickRef.current = true;
      window.setTimeout(() => {
        suppressMediaClickRef.current = false;
      }, 0);
    }
    videoGestureRef.current = null;
  }, []);

  const handleVideoClick = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (suppressMediaClickRef.current) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const video = videoRef.current;
      if (!video) {
        setPlaybackRequested(true);
        return;
      }
      if (video.paused) {
        void (async () => {
          try {
            await video.play();
          } catch {
            // Browser autoplay/gesture policy rejected playback.
          }
        })();
      } else {
        video.pause();
      }
    },
    [setPlaybackRequested, videoRef],
  );

  return {
    suppressMediaClickRef,
    handleVideoPointerDown,
    handleVideoPointerMove,
    finishVideoPointer,
    handleVideoClick,
  };
}
