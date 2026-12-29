/* CAD reader worker for the one-page estimator. Reads and measures the file off the main thread.
   The file never leaves the browser here. */
'use strict';

var occt = null;

function stage(id, name, pct) {
  self.postMessage({ id: id, type: 'stage', stage: name, pct: pct });
}

self.onmessage = async function (event) {
  var msg = event.data || {};
  var id = msg.id;
  try {
    if (!occt) {
      importScripts('vendor/occt-import-js.js');
      importScripts('quote-settings.js');
      importScripts('cad.js');
      occt = await occtimportjs({ locateFile: function (path) { return 'vendor/' + path; } });
    }
    stage(id, 'reader', 25);
    var cad = self.GCPCad;
    var buffer = new Uint8Array(msg.buffer);
    var params = {
      linearUnit: 'inch',
      linearDeflectionType: 'absolute_value',
      linearDeflection: 0.0005,
      angularDeflection: 0.3
    };
    var kind = msg.kind;
    var result = (kind === 'iges' || kind === 'igs')
      ? occt.ReadIgesFile(buffer, params)
      : occt.ReadStepFile(buffer, params);
    if (!result || !result.success || !result.meshes || !result.meshes.length) {
      self.postMessage({ id: id, type: 'error', message: 'The CAD file could not be opened.' });
      return;
    }
    stage(id, 'parsed', 65);
    var bodies = cad.findSolidBodies(result.meshes);
    if (!bodies.solidCount) {
      self.postMessage({ id: id, type: 'error', message: 'The CAD file could not be opened.' });
      return;
    }
    if (bodies.solidCount > 1) {
      self.postMessage({ id: id, type: 'error', multiBody: true });
      return;
    }
    result.meshes = bodies.solids;
    var measurements = cad.measureMeshes(result.meshes);
    var suggestion = cad.roundPartCheck(measurements);
    stage(id, 'measured', 80);
    self.postMessage({ id: id, type: 'done', meshes: result.meshes, measurements: measurements, suggestion: suggestion });
  } catch (err) {
    self.postMessage({ id: id, type: 'error', message: err && err.message ? err.message : 'The CAD file could not be opened.', readerFailed: !occt });
  }
};
