# Modell som ligger i appen

`personer-1.onnx` (4,4 MB) finner hvor det er mennesker i et bilde. Den er «Selfie Multiclass 256 × 256» fra Google MediaPipe,
lisens Apache 2.0 (https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter). Endret: gjort om fra TFLite til ONNX
med tf2onnx, og vektene er lagret som 8-biters heltall. Brukes i `src/features/isolate-subject/engine/segmenter.ts`.

Filen hurtigbufres i nettleseren under navnet sitt. En ny utgave må få nytt nummer.
