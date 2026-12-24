// Google versioned, unmodified models. URLs below identify the source; only same-origin packaged assets are loaded at runtime.
const records = {
  hand: ['hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',7819105,'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1'],
  gesture: ['gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',8373440,'97952348cf6a6a4915c2ea1496b4b37ebabc50cbbf80571435643c455f2b0482'],
  face: ['face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',229746,'b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f'],
  faceLandmarks: ['face_landmarker/face_landmarker/float16/1/face_landmarker.task',3758596,'64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'],
  pose: ['pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',5777746,'59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a'],
  object: ['object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite',4602795,'0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb'],
  segment: ['image_segmenter/selfie_segmenter_landscape/float16/1/selfie_segmenter_landscape.tflite',250177,'490e9ea734313e0de10fa0cd9e3c6133e36ea4db2b7a49bde9ef019f72796b8e'],
  embed: ['image_embedder/mobilenet_v3_small/float32/1/mobilenet_v3_small.tflite',4117670,'bbbb4c51a55a53905af1daec995ca1aae355046f8839bb8c9f5ce9271394bc40'],
  audio: ['audio_classifier/yamnet/float32/1/yamnet.tflite',4126810,'4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faF'],
  text: ['text_classifier/bert_classifier/float32/1/bert_classifier.tflite',25707538,'9b45012ab143d88d61e10ea501d6c8763f7202b86fa987711519d89bfa2a88b1'],
  textEmbed: ['text_embedder/bert_embedder/float32/1/bert_embedder.tflite',26142232,'02ae6279faf86c2cd4ff18f61876c878bcc0b572b472f0678897a184c4ac7ef6'],
} as const
export type Preset = keyof typeof records
export const cards: Record<Preset,string> = {hand:'vision/hand_landmarker',gesture:'vision/gesture_recognizer',face:'vision/face_detector',
  faceLandmarks:'vision/face_landmarker',pose:'vision/pose_landmarker',object:'vision/object_detector',segment:'vision/image_segmenter',
  embed:'vision/image_embedder',audio:'audio/audio_classifier',text:'text/text_classifier',textEmbed:'text/text_embedder'}
export function getModelSource(key:Preset) {
  const [path,size,sha]=records[key]
  return {source:'https://storage.googleapis.com/mediapipe-models/'+path,size,sha256:sha.toLowerCase(),file:path.split('/').at(-1)!}
}
