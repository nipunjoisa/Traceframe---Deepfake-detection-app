#!/bin/sh
# Builds the three demo clips in demo-clips/ (gitignored) from openly licensed
# sources plus one locally generated TTS clip. Requires curl and ffmpeg; the
# TTS clip needs macOS `say`.
set -e
cd "$(dirname "$0")/.."
mkdir -p demo-clips
UA="TraceFrame-demo/1.0 (academic prototype)"
COMMONS=https://upload.wikimedia.org/wikipedia/commons

# 1. Real face + real speech: White House weekly address, 2016-03-12 (public domain, US Government).
if [ ! -f demo-clips/1_real_face.mp4 ]; then
  curl -sL -A "$UA" -o demo-clips/.weekly.webm "$COMMONS/c/ce/2016-03-12_President_Obama%27s_Weekly_Address.webm"
  ffmpeg -v error -y -ss 5 -i demo-clips/.weekly.webm -t 30 -vf scale=-2:720 -c:v libx264 -pix_fmt yuv420p -c:a aac demo-clips/1_real_face.mp4
  rm -f demo-clips/.weekly.webm
fi

# 2. Known face deepfake: RepresentUs "Putin" ad (2020), CC BY 3.0, disclosed by its makers as not real.
[ -f demo-clips/2_deepfake_face.webm ] || curl -sL -A "$UA" -o demo-clips/2_deepfake_face.webm \
  "$COMMONS/a/af/Vladimir_Putin_warning_Americans_on_election_interference_and_increasing_political_divide.webm"

# 3. Synthetic speech, no face: macOS text-to-speech over a plain background.
if [ ! -f demo-clips/3_tts_no_face.mp4 ] && command -v say >/dev/null; then
  say -v Samantha -o demo-clips/.tts.aiff "My fellow citizens, the flood waters have reached the city centre this morning. Officials have asked every resident to remain indoors until further notice, and emergency teams are working through the night."
  D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 demo-clips/.tts.aiff)
  ffmpeg -v error -y -f lavfi -i "color=c=navy:s=640x360:r=25:d=$D" -i demo-clips/.tts.aiff -c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 192k -shortest demo-clips/3_tts_no_face.mp4
  rm -f demo-clips/.tts.aiff
fi
ls -la demo-clips
