// Calcul de la vision en arrière-plan, pour ne jamais bloquer l'affichage de la TV
/* global computeVisionData */
importScripts('/common.js');
self.onmessage = (e) => {
  const { id, scene } = e.data;
  let vis = null, err = null;
  try { vis = computeVisionData(scene); } catch (x) { err = String(x && x.message || x); }
  self.postMessage({ id, vis, err });
};
