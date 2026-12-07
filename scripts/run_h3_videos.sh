#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
H3="${H3_SCRIPT:-}"
if [[ -z "$H3" || ! -f "$H3" ]]; then
  echo "Error: set H3_SCRIPT=/path/to/h3.py before running." >&2
  exit 1
fi
IN_DIR="$ROOT/research/h3_inputs"
OUT_DIR="$ROOT/public/assets/video"
mkdir -p "$OUT_DIR"

encode_clip() {
  local raw="$1"
  local dest="$2"
  local dur
  dur=$(ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "$raw")
  echo "[h3] raw=$raw dur=${dur}s -> $dest"
  # Trim first 0.55s dead i2v start per prompting.md, scale to crisp 960x560 exact stage size, faststart H.264 + AAC
  ffmpeg -y -ss 0.55 -i "$raw" \
    -vf "scale=960:560:force_original_aspect_ratio=increase,crop=960:560" \
    -c:v libx264 -preset medium -crf 22 -pix_fmt yuv420p \
    -c:a aac -b:a 128k -movflags +faststart \
    "$dest"
  ls -lh "$dest"
}

run_one() {
  local name="$1"
  local img="$2"
  local prompt="$3"
  local dest="$OUT_DIR/${name}.mp4"
  if [[ -f "$dest" && -s "$dest" ]]; then
    echo "[h3] skip existing $dest"
    return 0
  fi
  echo "[h3] === Generating $name from $img ==="
  local raw_out
  raw_out=$(python3 "$H3" gen "$prompt" \
    --image "$img" \
    --turbo --steps 10 \
    -W 1344 -H 768 -L 141 \
    --seed 20130415 \
    --out "/tmp/snjlw_h3_${name}.mp4" 2>&1 || true)
  local raw_file="/tmp/snjlw_h3_${name}.mp4"
  if [[ ! -f "$raw_file" ]]; then
    raw_file=$(ls -t "$HOME/Movies/comfyui/"*.mp4 2>/dev/null | head -n 1 || true)
  fi
  if [[ -f "$raw_file" ]]; then
    encode_clip "$raw_file" "$dest"
  else
    echo "[h3] ERROR: output not found for $name" >&2
    return 1
  fi
}

# 1. Splash screen sunny weekend morning animation
run_one "splash_morning" "$IN_DIR/splash_h3.png" \
  "A lively 2D hand-painted anime cartoon opening illustration comes gently alive on a bright sunlit weekend morning. Golden sunburst rays rotate softly across the blue sky as a warm gentle piano melody and soft cheerful morning birdsong begin. Fluffy white clouds drift slowly past sparkling floating star motes that twinkle with delicate celesta chimes. On the right, the cheerful girl smiles and waves slightly while her dark twin buns, jacket ribbon, and the green bicycle spoke glints flutter in a crisp warm breeze; the boy in his red-brown cap beams warmly and nods as light wind rustles softly. Around them, the tiny green leaf fawn ears twitch happily, the little white fire rabbit flicks its glowing orange-red flame tail with a cozy soft crackle, the blue golden-crowned bear cub bounces eagerly, and the round blue penguin flaps its tiny wings joyfully. Smooth cel-shaded 2D animation with steady static framing, bright comforting acoustic piano, gentle glockenspiel arpeggio, and upbeat sunny outdoor breeze continuing throughout."

# 2. Prologue starry planet Earth opening animation
run_one "prologue_earth" "$IN_DIR/prologue_h3.png" \
  "A dreamy 2D anime fantasy space prologue gently breathes with wonder. The luminous blue planet Earth slowly rotates in the center while soft white cloud swirls drift across sparkling oceans, accompanied by a warm sweeping orchestral harp arpeggio and deep peaceful ambient pad. Along the horizon rim, golden morning sunlight blooms warmly and gentle pastel aurora ribbons shimmer outward with crystalline wind-chime sparkles. Across the starry indigo cosmos, comic-style four-point stars softly twinkle and tiny golden dust motes float steadily forward toward the viewer as the camera performs a very slow, smooth zoom in. Rich warm nostalgic piano chords and glowing celestial strings swell gently through the entire clip."

# Also save poster frame for mega evo
python3 -c "from PIL import Image; im=Image.open('$IN_DIR/mega_evo_h3.png').convert('RGB').resize((960,560), Image.Resampling.LANCZOS); im.save('$ROOT/public/assets/maps/mega_evo_poster.jpg', quality=90)"

# 3. Mega evolution crystal awakening burst
if [[ -f "$IN_DIR/mega_evo_h3.png" && -s "$IN_DIR/mega_evo_h3.png" ]]; then
  run_one "mega_evo" "$IN_DIR/mega_evo_h3.png" \
    "An exhilarating 2D anime mega-evolution awakening burst unfolds around the centered red-and-white sprite ball with its glowing golden triangle clasp. Swirling ribbons of blue, gold, crimson, and emerald crystal energy spin faster and faster around the floating sphere as a shimmering rising synth choir and rapid crystal chime crescendo build tension. Bright comic-style golden lightning bolts crackle across the frame with sharp electric zaps while the golden triangle clasp ignites with blinding radiant warmth. Sparkling geometric crystal shards spiral outward as the camera pushes smoothly inward into a triumphant burst of golden prismatic light, punctuated by a deep resonant bass boom, heroic soaring brass fanfare, and sparkling magic bells sustaining to the end."
else
  echo "[h3] mega_evo_h3.png not present after wait, skipping."
fi

echo "[h3] ALL DONE!"
ls -lh "$OUT_DIR"
