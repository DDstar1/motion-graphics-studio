'use client';

import { useEffect, useRef, useState } from 'react';
import { MediaVideo, Photo } from './ui';

type Props = { image: string; video?: string; title: string };

export function ProjectCardCover(props: Props) {
  return <Cover key={`${props.image}\n${props.video ?? ''}`} {...props} />;
}

function Cover({ image, video, title }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const showImage = Boolean(image && !imageFailed);

  useEffect(() => {
    if (showImage || !video || !container.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      let active = true;
      queueMicrotask(() => { if (active) setVisible(true); });
      return () => { active = false; };
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: '160px' });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, [showImage, video]);

  return <div className="project-card-cover" ref={container}>
    {showImage ? <Photo src={image} alt={`${title} cover`} onError={() => setImageFailed(true)} />
      : video && visible && !videoFailed ? <MediaVideo
        className="project-card-video"
        src={video}
        muted
        playsInline
        preload="metadata"
        aria-label={`${title} first project frame`}
        onLoadedMetadata={event => {
          const element = event.currentTarget;
          // Seek inside the first frame so metadata-only browsers decode and
          // paint a preview at time zero, without playing the clip.
          if (Number.isFinite(element.duration) && element.duration > 0) {
            element.currentTime = Math.min(0.001, element.duration / 2);
          }
        }}
        onLoadedData={event => event.currentTarget.pause()}
        onError={() => setVideoFailed(true)}
      /> : <Photo alt={`${title} cover`} />}
  </div>;
}
