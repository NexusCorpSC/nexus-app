//! Region screen capture and OCR feeding the quick-search overlay.
//!
//! Windows-only, matching the single target platform. `xcap` reads the monitor
//! pixels and `Windows.Media.Ocr` — the engine shipped with the OS — recognises
//! the text, so there is no Tesseract binary or training data to bundle.

use serde::{Deserialize, Serialize};

/// Smallest selection worth running OCR on, in pixels. Below this a drag is
/// almost certainly a stray click.
#[cfg(windows)]
const MIN_SELECTION_PX: u32 = 8;

/// Longest side an enlarged crop may reach. Windows OCR refuses bitmaps past a
/// limit of its own, a little above this one.
#[cfg(windows)]
const MAX_SCALED_SIDE: u32 = 8_192;

/// Most pixels an enlarged crop may hold: past this the resize costs more time
/// than the sharper glyphs win back.
#[cfg(windows)]
const MAX_SCALED_PIXELS: u32 = 8_000_000;

/// How much to enlarge a crop before reading it, or `None` to read it as it is.
///
/// The engine reads a game HUD far better when the glyphs are document-sized,
/// and a selection drawn around a mission log is small enough to take the full
/// 3× while staying inside both limits.
#[cfg(windows)]
fn upscale(width: u32, height: u32) -> Option<u32> {
    let side = width.max(height).max(1);
    let pixels = width.max(1) * height.max(1);

    (2..=3).rev().find(|factor| {
        side * factor <= MAX_SCALED_SIDE && pixels * factor * factor <= MAX_SCALED_PIXELS
    })
}

#[cfg(not(windows))]
const UNSUPPORTED: &str = "Screen capture is only available on Windows.";

/// Selection rectangle, as fractions (0..1) of the capture window's client area.
///
/// Normalised coordinates keep DPI out of the protocol: the frontend never has
/// to know the monitor's scale factor, and the values map onto the captured
/// image whatever its pixel size.
///
/// The fields are only read by the Windows capture path, but the type stays
/// cross-platform because it is the Tauri command's argument.
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Selection {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Where a capture was taken from, in physical pixels of the virtual desktop.
#[derive(Debug, Clone, Copy)]
pub struct MonitorRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// A frozen monitor snapshot.
///
/// The pixels are grabbed *before* the selection window is shown, so the
/// overlay's own dimming layer can never end up in the OCR input — and the
/// user drags over a still image rather than a moving screen.
pub struct Capture {
    #[cfg(windows)]
    image: xcap::image::RgbaImage,
    pub monitor: MonitorRect,
}

/// Grabs the monitor containing the given virtual-desktop point.
#[cfg(windows)]
pub fn grab(x: i32, y: i32) -> Result<Capture, String> {
    let monitor = xcap::Monitor::from_point(x, y)
        .map_err(|e| format!("no monitor found at ({x}, {y}): {e}"))?;

    let geometry = |label: &str, e: xcap::XCapError| format!("cannot read monitor {label}: {e}");

    let monitor_rect = MonitorRect {
        x: monitor.x().map_err(|e| geometry("x", e))?,
        y: monitor.y().map_err(|e| geometry("y", e))?,
        width: monitor.width().map_err(|e| geometry("width", e))?,
        height: monitor.height().map_err(|e| geometry("height", e))?,
    };

    let image = monitor
        .capture_image()
        .map_err(|e| format!("screen capture failed: {e}"))?;

    Ok(Capture {
        image,
        monitor: monitor_rect,
    })
}

#[cfg(not(windows))]
pub fn grab(_x: i32, _y: i32) -> Result<Capture, String> {
    Err(UNSUPPORTED.to_string())
}

#[cfg(windows)]
impl Selection {
    /// Converts to pixel bounds inside an image, clamped to its edges.
    fn to_pixels(
        self,
        image_width: u32,
        image_height: u32,
    ) -> Result<(u32, u32, u32, u32), String> {
        let to_px = |value: f64, max: u32| {
            (value * f64::from(max)).round().clamp(0.0, f64::from(max)) as u32
        };

        let left = to_px(self.x, image_width);
        let top = to_px(self.y, image_height);
        let right = to_px(self.x + self.width, image_width);
        let bottom = to_px(self.y + self.height, image_height);

        let width = right.saturating_sub(left);
        let height = bottom.saturating_sub(top);

        if width < MIN_SELECTION_PX || height < MIN_SELECTION_PX {
            return Err("selection too small to read".to_string());
        }

        Ok((left, top, width, height))
    }
}

/// Adds context to a WinRT failure.
///
/// A function rather than a closure returning a closure: that form cannot infer
/// a lifetime for a borrowed context. Every caller passes a literal anyway.
#[cfg(windows)]
fn winerr(context: &'static str) -> impl Fn(windows::core::Error) -> String {
    move |error| format!("{context}: {error}")
}

#[cfg(windows)]
impl Capture {
    /// Crops the selection out of the snapshot, unread: the NPS reads it its
    /// own way (`nps_screen.rs`).
    pub fn crop(&self, selection: Selection) -> Result<xcap::image::RgbaImage, String> {
        let (left, top, width, height) =
            selection.to_pixels(self.image.width(), self.image.height())?;
        Ok(xcap::image::imageops::crop_imm(&self.image, left, top, width, height).to_image())
    }

    /// Crops the selection out of the snapshot and returns the text found in it.
    ///
    /// Async because `windows-future` 0.3 dropped the blocking `get()` on
    /// `IAsyncOperation` in favour of `IntoFuture`.
    pub async fn recognize(&self, selection: Selection) -> Result<String, String> {
        let (left, top, width, height) =
            selection.to_pixels(self.image.width(), self.image.height())?;

        let region =
            xcap::image::imageops::crop_imm(&self.image, left, top, width, height).to_image();
        read_region(region).await
    }
}

/// Reads a screenshot pasted or dropped in the app — the bytes of an image
/// file, PNG as the clipboard gives it — the way a region capture is read.
#[cfg(windows)]
pub async fn recognize_image(bytes: Vec<u8>) -> Result<String, String> {
    let image = xcap::image::load_from_memory(&bytes)
        .map_err(|e| format!("cannot decode the image: {e}"))?
        .to_rgba8();
    read_region(image).await
}

#[cfg(not(windows))]
pub async fn recognize_image(_bytes: Vec<u8>) -> Result<String, String> {
    Err(UNSUPPORTED.to_string())
}

/// The text in a region of the screen, read the way that suits what it shows.
#[cfg(windows)]
async fn read_region(region: xcap::image::RgbaImage) -> Result<String, String> {
    let (mut pixels, width, height) = prepare(region);

    let text = read_text(&pixels, width, height).await?;
    let looks_like: fn(&str) -> bool = if is_work_order(&text) {
        is_work_order
    } else if is_item_tooltip(&text) {
        is_item_tooltip
    } else {
        return Ok(text);
    };

    // A refinery work order is small light text on a dark panel, and read
    // as it is, the engine drops its short names — "TIN" — outright. Grey
    // and inverted into dark text on white, as Nexus Tools prepares the
    // same panel for Tesseract, it keeps them. An item tooltip is the same
    // light text on a dark, half-transparent panel, its resources on
    // coloured tags. Only these are read again: the mission log is read well
    // enough as it is.
    invert(&mut pixels);

    let inverted = read_text(&pixels, width, height).await?;
    Ok(if looks_like(&inverted) {
        inverted
    } else {
        text
    })
}

/// Enlarges a crop and turns it into the BGRA8 pixels the engine reads.
///
/// The engine is trained on document-sized text and reads a game HUD poorly
/// at native resolution: letters come back as their look-alikes and short
/// words are dropped outright. Enlarging the crop first costs a few
/// milliseconds on a region this small and buys back most of it.
#[cfg(windows)]
fn prepare(region: xcap::image::RgbaImage) -> (Vec<u8>, u32, u32) {
    let (width, height) = region.dimensions();
    let (region, width, height) = match upscale(width, height) {
        Some(factor) => {
            let (scaled_width, scaled_height) = (width * factor, height * factor);
            (
                xcap::image::imageops::resize(
                    &region,
                    scaled_width,
                    scaled_height,
                    xcap::image::imageops::FilterType::Lanczos3,
                ),
                scaled_width,
                scaled_height,
            )
        }
        None => (region, width, height),
    };

    // Windows OCR expects BGRA8 while xcap hands back RGBA8. Alpha is forced
    // opaque: a screenshot carries none, and a zero would blank the bitmap the
    // engine sees.
    let mut pixels = region.into_raw();
    for pixel in pixels.as_chunks_mut::<4>().0 {
        pixel.swap(0, 2);
        pixel[3] = 0xFF;
    }

    (pixels, width, height)
}

/// Greys BGRA8 pixels and inverts them: light text on a dark game scene
/// becomes dark text on white, the engine's home ground.
#[cfg(windows)]
fn invert(pixels: &mut [u8]) {
    for pixel in pixels.as_chunks_mut::<4>().0 {
        let [b, g, r, _] = *pixel;
        let grey = (299 * u32::from(r) + 587 * u32::from(g) + 114 * u32::from(b)) / 1000;
        let inverted = 255 - grey.min(255) as u8;
        pixel[0] = inverted;
        pixel[1] = inverted;
        pixel[2] = inverted;
    }
}

/// Grabs one region of a monitor as it is now, without freezing anything:
/// what the NPS reads every second or so (`nps_screen.rs`). `origin` is the
/// monitor's top-left corner on the virtual desktop. Blocking.
#[cfg(windows)]
pub fn grab_region(
    origin: (i32, i32),
    selection: Selection,
) -> Result<xcap::image::RgbaImage, String> {
    let monitor = xcap::Monitor::from_point(origin.0, origin.1)
        .map_err(|e| format!("no monitor found at ({}, {}): {e}", origin.0, origin.1))?;
    let width = monitor
        .width()
        .map_err(|e| format!("cannot read monitor width: {e}"))?;
    let height = monitor
        .height()
        .map_err(|e| format!("cannot read monitor height: {e}"))?;
    let (left, top, width, height) = selection.to_pixels(width, height)?;

    monitor
        .capture_region(left, top, width, height)
        .map_err(|e| format!("screen capture failed: {e}"))
}

/// Reads a region twice, as it is and greyed and inverted: the two readings
/// the NPS compares (`nps_screen.rs`). Enlarged once for both.
#[cfg(windows)]
pub async fn read_both_ways(region: xcap::image::RgbaImage) -> Result<(String, String), String> {
    let (pixels, width, height) = prepare(region);
    let mut inverted = pixels.clone();
    invert(&mut inverted);
    let plain = read_text(&pixels, width, height).await?;
    let inverted = read_text(&inverted, width, height).await?;
    Ok((plain, inverted))
}

/// Whether text read looks like a completed refinery work order: its column
/// header, long enough words to survive any capture. The frontend decides for
/// good (see `refinery-work-order.ts`); this only picks the reading to send.
#[cfg(windows)]
fn is_work_order(text: &str) -> bool {
    let text = text.to_lowercase();
    text.contains("yielded") || (text.contains("materials") && text.contains("quality"))
}

/// Whether text read looks like an item tooltip: the labels of its property
/// lines, "Capacity:" over a box of ore, "Volume:" over any other object.
/// The frontend decides for good (see `item-tooltip.ts`).
#[cfg(windows)]
fn is_item_tooltip(text: &str) -> bool {
    let text = text.to_lowercase();
    text.contains("capacity") || text.contains("volume")
}

/// The OS engine, made once: the NPS reads the screen every second or so.
///
/// Follows the languages configured in Windows; recognition quality depends
/// on the matching language pack being installed. A failure is not kept, so
/// a language pack installed meanwhile is picked up on the next try.
#[cfg(windows)]
fn engine() -> Result<windows::Media::Ocr::OcrEngine, String> {
    use std::sync::OnceLock;
    use windows::Media::Ocr::OcrEngine;

    static ENGINE: OnceLock<OcrEngine> = OnceLock::new();
    if let Some(engine) = ENGINE.get() {
        return Ok(engine.clone());
    }
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .map_err(|e| format!("no OCR engine available ({e}) — install a Windows language pack"))?;
    Ok(ENGINE.get_or_init(|| engine).clone())
}

/// Runs the OS engine over BGRA8 pixels and returns the lines it read.
#[cfg(windows)]
async fn read_text(pixels: &[u8], width: u32, height: u32) -> Result<String, String> {
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Storage::Streams::DataWriter;

    // Scoped so only `Send` values survive to the await below.
    let bitmap = {
        let writer = DataWriter::new().map_err(winerr("cannot allocate OCR buffer"))?;
        writer
            .WriteBytes(pixels)
            .map_err(winerr("cannot fill OCR buffer"))?;
        let buffer = writer
            .DetachBuffer()
            .map_err(winerr("cannot detach OCR buffer"))?;

        SoftwareBitmap::CreateCopyFromBuffer(
            &buffer,
            BitmapPixelFormat::Bgra8,
            width as i32,
            height as i32,
        )
        .map_err(winerr("cannot build bitmap"))?
    };

    let engine = engine()?;

    let result = engine
        .RecognizeAsync(&bitmap)
        .map_err(winerr("OCR call failed"))?
        .await
        .map_err(winerr("OCR failed"))?;

    // Line by line rather than `OcrResult::Text()`, which glues every line
    // together with a single space: a mission log read that way arrives as
    // one endless sentence, and the objectives can no longer be told apart.
    let lines = result.Lines().map_err(winerr("cannot read OCR output"))?;
    let count = lines.Size().map_err(winerr("cannot count OCR lines"))?;

    let mut text = String::new();
    for index in 0..count {
        let line = lines
            .GetAt(index)
            .map_err(winerr("cannot read an OCR line"))?
            .Text()
            .map_err(winerr("cannot read an OCR line"))?
            .to_string_lossy();

        let line = line.trim();
        if line.is_empty() {
            continue;
        }

        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(line);
    }

    Ok(text)
}

#[cfg(not(windows))]
impl Capture {
    pub async fn recognize(&self, _selection: Selection) -> Result<String, String> {
        Err(UNSUPPORTED.to_string())
    }
}
