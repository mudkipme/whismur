import { rename, unlink } from "node:fs/promises";
import { extname, join } from "node:path";

export const AUDIO_CONTENT_TYPES: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".opus": "audio/ogg",
  ".webm": "audio/webm",
  ".flac": "audio/flac",
  ".wav": "audio/wav",
};

// Codecs browsers play, and the container ffmpeg can copy them into.
const COPY_CONTAINERS: Record<string, string> = {
  aac: ".m4a",
  mp3: ".mp3",
  opus: ".webm",
  vorbis: ".webm",
  flac: ".flac",
};

async function exec(cmd: string[], signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const proc = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const kill = () => proc.kill();
  signal?.addEventListener("abort", kill, { once: true });
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    signal?.throwIfAborted();
    if (code !== 0) {
      const detail = stderr.trim().split("\n").slice(-3).join(" ") || `exit code ${code}`;
      throw new Error(`${cmd[0]} failed: ${detail}`);
    }
    return stdout;
  } finally {
    signal?.removeEventListener("abort", kill);
  }
}

interface Probe {
  hasVideo: boolean;
  audioCodec: string | null;
  duration: number | null;
}

async function probe(path: string, signal?: AbortSignal): Promise<Probe> {
  const output = await exec(
    ["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,codec_name,disposition:format=duration", "-of", "json", path],
    signal,
  );
  const info = JSON.parse(output) as {
    streams?: { codec_type?: string; codec_name?: string; disposition?: { attached_pic?: number } }[];
    format?: { duration?: string };
  };
  const streams = info.streams ?? [];
  const duration = Number(info.format?.duration);
  return {
    // Cover art in audio files is a video stream too, but not a video.
    hasVideo: streams.some((s) => s.codec_type === "video" && !s.disposition?.attached_pic),
    audioCodec: streams.find((s) => s.codec_type === "audio")?.codec_name ?? null,
    duration: Number.isFinite(duration) ? duration : null,
  };
}

/** Download a URL's best audio (or best overall) with yt-dlp. */
export async function downloadUrl(
  url: string,
  dir: string,
  stem: string,
  signal: AbortSignal,
): Promise<{ path: string; title: string | null }> {
  const output = await exec(
    [
      "yt-dlp",
      "--no-playlist",
      "--no-warnings",
      "--no-simulate",
      "--format", "bestaudio/best",
      "--output", join(dir, `${stem}.%(ext)s`),
      "--print", "after_move:%(.{filepath,title})j",
      "--",
      url,
    ],
    signal,
  );
  const line = output.trim().split("\n").at(-1);
  if (!line) throw new Error("yt-dlp returned no media");
  const info = JSON.parse(line) as { filepath?: string; title?: string };
  if (!info.filepath || !(await Bun.file(info.filepath).exists())) throw new Error("yt-dlp returned no media");
  return { path: info.filepath, title: info.title ?? null };
}

/**
 * Turn a source file into the stored audio file `<dir>/<stem><ext>`.
 *
 * Browser-playable audio files are kept as they are. Video (and audio the
 * browser cannot play) is reduced to its first audio track, copied when the
 * codec allows and transcoded to AAC otherwise. The source file is consumed.
 */
export async function storeAudio(
  source: string,
  dir: string,
  stem: string,
  signal: AbortSignal,
): Promise<{ file: string; duration: number | null }> {
  const info = await probe(source, signal);
  if (!info.audioCodec) throw new Error("The file has no audio track");

  const sourceExt = extname(source).toLowerCase();
  if (!info.hasVideo && sourceExt in AUDIO_CONTENT_TYPES) {
    const file = stem + sourceExt;
    await rename(source, join(dir, file));
    return { file, duration: info.duration };
  }

  const copyExt = COPY_CONTAINERS[info.audioCodec];
  const attempts: [string, string[]][] = [];
  if (copyExt) attempts.push([copyExt, ["-c:a", "copy"]]);
  attempts.push([".m4a", ["-c:a", "aac", "-b:a", "192k"]]);

  let lastError: unknown;
  for (const [ext, codecArgs] of attempts) {
    const file = stem + ext;
    const target = join(dir, file);
    try {
      await exec(
        [
          "ffmpeg", "-nostdin", "-v", "error", "-y", "-i", source,
          "-map", "0:a:0", "-vn", "-sn", "-dn", ...codecArgs,
          ...(ext === ".m4a" ? ["-movflags", "+faststart"] : []),
          target,
        ],
        signal,
      );
      await unlink(source).catch(() => undefined);
      return { file, duration: info.duration };
    } catch (error) {
      await unlink(target).catch(() => undefined);
      signal.throwIfAborted();
      lastError = error;
    }
  }
  throw lastError;
}
