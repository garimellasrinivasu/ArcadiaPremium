package com.arcadia.premium.service;

import com.arcadia.premium.model.PlotProjectFile;
import com.arcadia.premium.repository.PlotProjectFileRepository;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Converts site videos into full HD MP4s that play on any phone or computer, and makes a cover picture.
 * One at a time in the background. If a video can't be converted, the original is kept and can be downloaded.
 */
@Service
public class PlotVideoConverter {

    private static final Logger log = LoggerFactory.getLogger(PlotVideoConverter.class);

    private final PlotProjectFileRepository files;
    private final PlotProjectService service;
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "plot-video");
        t.setDaemon(true);
        return t;
    });

    @Value("${app.plot-projects.ffmpeg:ffmpeg}")
    private String ffmpeg;

    public PlotVideoConverter(PlotProjectFileRepository files, PlotProjectService service) {
        this.files = files;
        this.service = service;
    }

    /** Picks up anything left half-done by a restart */
    @EventListener(ApplicationReadyEvent.class)
    public void resume() {
        files.findByStatus("PROCESSING").forEach(f -> submit(f.id));
    }

    public void submit(Long id) {
        worker.submit(() -> convert(id));
    }

    @PreDestroy
    public void stop() {
        worker.shutdownNow();
    }

    private void convert(Long id) {
        PlotProjectFile f = files.findById(id).orElse(null);
        if (f == null || !"PROCESSING".equals(f.status)) return;
        String base = f.fileName.replaceAll("-src\\..*$", "");
        Path mp4 = null, thumb = null;
        try {
            Path src = service.path(f, f.fileName);
            mp4 = service.path(f, base + ".mp4");
            thumb = service.path(f, base + "-t.jpg");
            run(List.of(ffmpeg, "-y", "-v", "error", "-i", src.toString(),
                    "-vf", "scale=w='if(gte(iw,ih),min(1920,iw),-2)':h='if(gte(iw,ih),-2,min(1920,ih))',crop=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
                    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-threads", "2",
                    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", mp4.toString()), 3600);
            run(List.of(ffmpeg, "-y", "-v", "error", "-i", mp4.toString(),
                    "-vf", "thumbnail,scale=w='if(gte(iw,ih),640,-2)':h='if(gte(iw,ih),-2,640)'",
                    "-frames:v", "1", "-q:v", "4", thumb.toString()), 300);
            PlotProjectFile now = files.findById(id).orElse(null);
            if (now == null) { // deleted meanwhile
                Files.deleteIfExists(mp4);
                Files.deleteIfExists(thumb);
                return;
            }
            now.fileName = base + ".mp4";
            now.thumbName = base + "-t.jpg";
            now.contentType = "video/mp4";
            now.sizeBytes = Files.size(mp4);
            now.status = "READY";
            files.save(now);
            Files.deleteIfExists(src);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt(); // stopping: done again at the next start
        } catch (Exception e) {
            log.warn("Plot project video {} could not be converted: {}", id, e.getMessage());
            try {
                if (mp4 != null) Files.deleteIfExists(mp4);
                if (thumb != null) Files.deleteIfExists(thumb);
            } catch (IOException ignored) { }
            files.findById(id).ifPresent(now -> {
                now.status = "FAILED";
                now.statusNote = "Could not prepare this video for playing. The original can be downloaded.";
                files.save(now);
            });
        }
    }

    private static void run(List<String> cmd, int timeoutSec) throws IOException, InterruptedException {
        Path out = Files.createTempFile("plot-video", ".log");
        Process proc = null;
        try {
            proc = new ProcessBuilder(cmd).redirectErrorStream(true).redirectOutput(out.toFile()).start();
            if (!proc.waitFor(timeoutSec, TimeUnit.SECONDS)) throw new IOException("took too long");
            if (proc.exitValue() != 0) {
                String text = Files.readString(out, java.nio.charset.StandardCharsets.ISO_8859_1);
                throw new IOException(text.substring(0, Math.min(300, text.length())));
            }
        } finally {
            if (proc != null) proc.destroyForcibly();
            Files.deleteIfExists(out);
        }
    }
}
