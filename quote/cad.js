/* Browser CAD measurements from an occt-import-js result. Units are inches. */

(function (root) {
  'use strict';

  function measureMeshes(meshes) {
    var min = [Infinity, Infinity, Infinity];
    var max = [-Infinity, -Infinity, -Infinity];
    var volume = 0;
    var area = 0;
    var faceCount = 0;
    var triangleCount = 0;
    var vertices = [];

    meshes.forEach(function (mesh) {
      var pos = mesh.attributes.position.array;
      var idx = mesh.index.array;
      var normals = mesh.attributes.normal && mesh.attributes.normal.array;
      faceCount += (mesh.brep_faces && mesh.brep_faces.length) || 0;
      triangleCount += idx.length / 3;
      for (var i = 0; i < pos.length; i += 3) {
        var x = pos[i], y = pos[i + 1], z = pos[i + 2];
        if (x < min[0]) min[0] = x;
        if (y < min[1]) min[1] = y;
        if (z < min[2]) min[2] = z;
        if (x > max[0]) max[0] = x;
        if (y > max[1]) max[1] = y;
        if (z > max[2]) max[2] = z;
        vertices.push(x, y, z);
      }
      for (var t = 0; t < idx.length; t += 3) {
        var a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
        var ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
        var bx = pos[b], by = pos[b + 1], bz = pos[b + 2];
        var cx = pos[c], cy = pos[c + 1], cz = pos[c + 2];
        var abx = bx - ax, aby = by - ay, abz = bz - az;
        var acx = cx - ax, acy = cy - ay, acz = cz - az;
        var nx = aby * acz - abz * acy;
        var ny = abz * acx - abx * acz;
        var nz = abx * acy - aby * acx;
        area += 0.5 * Math.hypot(nx, ny, nz);
        volume += (ax * (by * cz - bz * cy) + bx * (cy * az - cz * ay) + cx * (ay * bz - az * by)) / 6;
      }
      mesh._normals = normals;
    });

    var bboxIn = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    return {
      bboxIn: bboxIn,
      min: min,
      max: max,
      volumeIn3: Math.abs(volume),
      surfaceAreaIn2: area,
      faceCount: faceCount,
      triangleCount: triangleCount,
      meshCount: meshes.length,
      vertices: vertices
    };
  }

  function roundPartCheck(measurements) {
    var bbox = measurements.bboxIn;
    var axes = [
      { axis: 0, u: 1, v: 2, pair: Math.abs(bbox[1] - bbox[2]) / Math.max(bbox[1], bbox[2], 1e-9) },
      { axis: 1, u: 0, v: 2, pair: Math.abs(bbox[0] - bbox[2]) / Math.max(bbox[0], bbox[2], 1e-9) },
      { axis: 2, u: 0, v: 1, pair: Math.abs(bbox[0] - bbox[1]) / Math.max(bbox[0], bbox[1], 1e-9) }
    ];
    axes.sort(function (a, b) { return a.pair - b.pair; });
    var candidate = axes[0];
    if (candidate.pair > 0.08) {
      return {
        isRound: false,
        suggestedProcess: 'mill',
        reason: 'The bounding box is not round, so milling is the default.'
      };
    }

    var verts = measurements.vertices;
    var minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (var i = 0; i < verts.length; i += 3) {
      var u = verts[i + candidate.u];
      var v = verts[i + candidate.v];
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    var cu = (minU + maxU) / 2;
    var cv = (minV + maxV) / 2;
    var half = Math.min(maxU - minU, maxV - minV) / 2;
    var maxR = 0;
    for (var j = 0; j < verts.length; j += 3) {
      var du = verts[j + candidate.u] - cu;
      var dv = verts[j + candidate.v] - cv;
      var r = Math.hypot(du, dv);
      if (r > maxR) maxR = r;
    }
    var ratio = half > 0 ? maxR / half : 99;
    var isRound = ratio <= 1.12;
    return {
      isRound: isRound,
      suggestedProcess: isRound ? 'turn' : 'mill',
      radiusRatio: ratio,
      reason: isRound
        ? 'Looks like a turned part: the cross-section is round.'
        : 'Looks like a milled part: the outline is not round.'
    };
  }

  function formatIn(n, digits) {
    return n.toFixed(digits == null ? 3 : digits);
  }

  var api = {
    measureMeshes: measureMeshes,
    roundPartCheck: roundPartCheck,
    formatIn: formatIn
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.GCPCad = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
