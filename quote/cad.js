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

  // ---------------------------------------------------------------- solid bodies
  // Groups occt-import-js meshes into solid bodies and drops surface, sheet, and
  // reference geometry (open shells) before counting parts. Each occt mesh is
  // one body or one piece of a body; open pieces that share boundary edges are
  // joined back into the solid they came from.

  var DEGENERATE_EDGE_IN = 1e-6;

  function meshTopology(mesh) {
    var pos = mesh.attributes.position.array;
    var idx = mesh.index.array;
    var ids = new Int32Array(pos.length / 3);
    var weld = new Map();
    var keys = [];
    var pts = [];
    for (var i = 0; i < pos.length / 3; i++) {
      var key = pos[i * 3].toFixed(5) + ',' + pos[i * 3 + 1].toFixed(5) + ',' + pos[i * 3 + 2].toFixed(5);
      if (!weld.has(key)) {
        weld.set(key, keys.length);
        keys.push(key);
        pts.push([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
      }
      ids[i] = weld.get(key);
    }
    var edges = new Map();
    var volume = 0;
    for (var t = 0; t < idx.length; t += 3) {
      var a = idx[t], b = idx[t + 1], c = idx[t + 2];
      var tri = [a, b, c];
      for (var e = 0; e < 3; e++) {
        var u = ids[tri[e]], v = ids[tri[(e + 1) % 3]];
        if (u === v) continue;
        var ek = Math.min(u, v) + '_' + Math.max(u, v);
        edges.set(ek, (edges.get(ek) || 0) + 1);
      }
      var ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
      var bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
      var cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
      volume += (ax * (by * cz - bz * cy) + bx * (cy * az - cz * ay) + cx * (ay * bz - az * by)) / 6;
    }
    var boundary = [];
    edges.forEach(function (count, ek) {
      if (count !== 1) return;
      var parts = ek.split('_');
      var p = pts[Number(parts[0])], q = pts[Number(parts[1])];
      var len = Math.sqrt((p[0] - q[0]) * (p[0] - q[0]) + (p[1] - q[1]) * (p[1] - q[1]) + (p[2] - q[2]) * (p[2] - q[2]));
      // A zero-length boundary edge is a tessellation artifact (for example a
      // sphere pole), not an opening.
      if (len <= DEGENERATE_EDGE_IN) return;
      var ka = keys[Number(parts[0])], kb = keys[Number(parts[1])];
      boundary.push(ka < kb ? ka + '|' + kb : kb + '|' + ka);
    });
    return { closed: boundary.length === 0, boundary: boundary, volume: volume };
  }

  function mergeMeshes(meshes) {
    if (meshes.length === 1) return meshes[0];
    var positions = [], normals = [], indices = [], faces = [];
    var offset = 0, triOffset = 0;
    var hasNormals = meshes.every(function (m) { return m.attributes.normal && m.attributes.normal.array; });
    meshes.forEach(function (m) {
      var pos = m.attributes.position.array;
      var i;
      for (i = 0; i < pos.length; i++) positions.push(pos[i]);
      if (hasNormals) {
        var n = m.attributes.normal.array;
        for (i = 0; i < n.length; i++) normals.push(n[i]);
      }
      var idx = m.index.array;
      for (i = 0; i < idx.length; i++) indices.push(idx[i] + offset);
      (m.brep_faces || []).forEach(function (f) {
        faces.push({ first: f.first + triOffset, last: f.last + triOffset, color: f.color });
      });
      offset += pos.length / 3;
      triOffset += idx.length / 3;
    });
    var merged = {
      name: meshes[0].name,
      attributes: { position: { array: positions } },
      index: { array: indices },
      brep_faces: faces,
      color: meshes[0].color
    };
    if (hasNormals) merged.attributes.normal = { array: normals };
    return merged;
  }

  // Returns { solids: [mesh], solidCount, ignoredSurfaceBodies, meshCount }.
  function findSolidBodies(meshes) {
    meshes = meshes || [];
    var topo = meshes.map(meshTopology);
    var solids = [];
    var ignored = 0;
    var open = [];
    meshes.forEach(function (mesh, i) {
      if (topo[i].closed) {
        if (Math.abs(topo[i].volume) > 1e-9) solids.push(mesh);
        else ignored++;
      } else {
        open.push(i);
      }
    });

    var parent = {};
    open.forEach(function (i) { parent[i] = i; });
    function find(i) {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    }
    var owners = new Map();
    open.forEach(function (i) {
      topo[i].boundary.forEach(function (edge) {
        if (!owners.has(edge)) owners.set(edge, []);
        owners.get(edge).push(i);
      });
    });
    owners.forEach(function (list) {
      for (var k = 1; k < list.length; k++) parent[find(list[k])] = find(list[0]);
    });
    var groups = {};
    open.forEach(function (i) {
      var rootId = find(i);
      (groups[rootId] = groups[rootId] || []).push(i);
    });
    Object.keys(groups).forEach(function (rootId) {
      var members = groups[rootId];
      if (members.length > 1) {
        var merged = mergeMeshes(members.map(function (i) { return meshes[i]; }));
        var mt = meshTopology(merged);
        if (mt.closed && Math.abs(mt.volume) > 1e-9) {
          solids.push(merged);
          return;
        }
      }
      ignored += members.length;
    });

    return {
      solids: solids,
      solidCount: solids.length,
      ignoredSurfaceBodies: ignored,
      meshCount: meshes.length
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
        ? 'This part looks round, so it needs a hand quote. Continue and send it to Joel with Request a Quote.'
        : 'Milling only keeps the instant estimate.'
    };
  }

  function formatIn(n, digits) {
    return n.toFixed(digits == null ? 3 : digits);
  }

  var api = {
    measureMeshes: measureMeshes,
    findSolidBodies: findSolidBodies,
    roundPartCheck: roundPartCheck,
    formatIn: formatIn
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.GCPCad = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
