/* Browser CAD measurements from an occt-import-js result. Units are inches. */

(function (root) {
  'use strict';

  function detectionSettings() {
    var settings = (typeof GCP_QUOTE_SETTINGS !== 'undefined' && GCP_QUOTE_SETTINGS) || {};
    if (typeof module === 'object' && module.exports) {
      try { settings = require('./quote-settings.js'); } catch (err) { settings = settings || {}; }
    }
    return {
      minAreaIn2: settings.SURFACING_MIN_AREA_IN2 != null ? settings.SURFACING_MIN_AREA_IN2 : 0.5,
      minAreaPct: settings.SURFACING_MIN_AREA_PCT != null ? settings.SURFACING_MIN_AREA_PCT : 3,
      planarDot: settings.SURFACING_PLANAR_DOT != null ? settings.SURFACING_PLANAR_DOT : 0.99,
      wallAxisTol: settings.SURFACING_WALL_AXIS_TOL != null ? settings.SURFACING_WALL_AXIS_TOL : 0.12
    };
  }

  function triangleNormal(pos, idx, t) {
    var a = idx[t * 3] * 3;
    var b = idx[t * 3 + 1] * 3;
    var c = idx[t * 3 + 2] * 3;
    var abx = pos[b] - pos[a];
    var aby = pos[b + 1] - pos[a + 1];
    var abz = pos[b + 2] - pos[a + 2];
    var acx = pos[c] - pos[a];
    var acy = pos[c + 1] - pos[a + 1];
    var acz = pos[c + 2] - pos[a + 2];
    var nx = aby * acz - abz * acy;
    var ny = abz * acx - abx * acz;
    var nz = abx * acy - aby * acx;
    var len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) return null;
    return { nx: nx / len, ny: ny / len, nz: nz / len, area: 0.5 * len };
  }

  function classifyFace(pos, idx, face, settings) {
    var normals = [];
    var area = 0;
    for (var t = face.first; t <= face.last; t++) {
      var tri = triangleNormal(pos, idx, t);
      if (!tri) continue;
      area += tri.area;
      normals.push(tri);
    }
    if (!normals.length) return { kind: 'planar', area: 0 };
    var ref = normals[0];
    var planar = true;
    for (var i = 1; i < normals.length; i++) {
      var dot = normals[i].nx * ref.nx + normals[i].ny * ref.ny + normals[i].nz * ref.nz;
      if (dot < settings.planarDot) {
        planar = false;
        break;
      }
    }
    if (planar) return { kind: 'planar', area: area };
    var axes = ['nx', 'ny', 'nz'];
    for (var axis = 0; axis < 3; axis++) {
      var wall = true;
      for (var n = 0; n < normals.length; n++) {
        if (Math.abs(normals[n][axes[axis]]) > settings.wallAxisTol) {
          wall = false;
          break;
        }
      }
      if (wall) return { kind: 'wall', area: area };
    }
    return { kind: 'freeform', area: area };
  }

  function classifyMeshes(meshes, settings) {
    var planarArea = 0;
    var wallArea = 0;
    var freeformArea = 0;
    var planarFaces = 0;
    var wallFaces = 0;
    var freeformFaces = 0;
    meshes.forEach(function (mesh) {
      var pos = mesh.attributes.position.array;
      var idx = mesh.index.array;
      var freeformRanges = [];
      (mesh.brep_faces || []).forEach(function (face) {
        var classified = classifyFace(pos, idx, face, settings);
        if (classified.kind === 'planar') {
          planarArea += classified.area;
          planarFaces += 1;
        } else if (classified.kind === 'wall') {
          wallArea += classified.area;
          wallFaces += 1;
        } else {
          freeformArea += classified.area;
          freeformFaces += 1;
          freeformRanges.push({ first: face.first, last: face.last });
        }
      });
      mesh._freeformRanges = freeformRanges;
    });
    var classifiedArea = planarArea + wallArea + freeformArea;
    var freeformPct = classifiedArea > 0 ? (freeformArea / classifiedArea) * 100 : 0;
    var hasSurfacing = freeformArea > settings.minAreaIn2 && freeformPct > settings.minAreaPct;
    return {
      has_3d_surfacing: hasSurfacing,
      freeform_area_in2: freeformArea,
      freeform_area_pct: freeformPct,
      planar_area_in2: planarArea,
      wall_area_in2: wallArea,
      planar_faces: planarFaces,
      wall_faces: wallFaces,
      freeform_faces: freeformFaces
    };
  }

  function measureMeshes(meshes) {
    var min = [Infinity, Infinity, Infinity];
    var max = [-Infinity, -Infinity, -Infinity];
    var volume = 0;
    var area = 0;
    var faceCount = 0;
    var triangleCount = 0;
    var vertices = [];
    var settings = detectionSettings();
    var surfacing = classifyMeshes(meshes, settings);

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
      vertices: vertices,
      has_3d_surfacing: surfacing.has_3d_surfacing,
      freeform_area_in2: surfacing.freeform_area_in2,
      freeform_area_pct: surfacing.freeform_area_pct,
      planar_area_in2: surfacing.planar_area_in2,
      wall_area_in2: surfacing.wall_area_in2,
      planar_faces: surfacing.planar_faces,
      wall_faces: surfacing.wall_faces,
      freeform_faces: surfacing.freeform_faces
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
        reason: 'Quoted as CNC milling.'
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
      suggestedProcess: 'mill',
      radiusRatio: ratio,
      reason: isRound
        ? 'This part looks round, so Joel will review the best way to make it and get back to you within one business day.'
        : 'Milling only keeps the instant estimate.'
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
