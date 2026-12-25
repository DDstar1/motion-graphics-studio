# Standard continuation VRAM benchmark — 2026-10-12

“Kai Introduces Himself” completed and was delivered through the normal application callback. Its predecessor, “Welcome To The Show,” was recovered from its existing uploaded video after the cut-boundary validation fix.

| Measurement | Result |
| --- | --- |
| GPU | RTX PRO 4000, instance 55470384 |
| Profile / quality | Standard / Standard |
| Sampling steps | 20 |
| Observed render peak VRAM | 16.737289 GB |
| Typical sampling VRAM reading | 14.350573 GB |
| Highest reported render temperature | ~87°C |
| Worker disk | 62 GB used / 80 GB allocated |
| Worker-reported execution time | 1,239.487 seconds |
| Saved output | H.264 + AAC, 480 × 832, 9.209 seconds, 4,017,780 bytes |

The clip is configured for 10 seconds; the delivered continuation segment is 9.209 seconds after extraction. The job is completed, the clip is validated, and the output's codec, dimensions, duration and audio were verified with ffprobe.

Monitoring began before assignment and continued through loading, sampling, decoding and delivery. Vast telemetry was polled roughly every 2–3 seconds, but the provider refreshes measurements less frequently. Intermittent zero values, stale startup readings and HTTP 503 failures occurred; monitoring resumed with saved samples. A 19.627911 GB pre-assignment reading was excluded from the render peak because Kai had not started.

These are **observed provider readings**, not a GPU allocator or NVML high-water mark. They can miss short-lived peaks. One Standard continuation on a 24 GB card does not establish an 18 GB minimum, and says nothing about Enhanced requirements. Keep the existing 24 GB Standard minimum pending controlled testing.

[Machine-readable measurements](kai-vram-benchmark-2026-10-12.json) retain the sampling intervals and measurement limits.
