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
      if (wall) return { kind: 'wall', area: area, axis: axis };
    }
    return { kind: 'freeform', area: area };
  }

  function setupAxesFromSides(sides) {
    if (!sides || sides.detectionFailed || !sides.debug || !sides.debug.sides || !sides.debug.sides.length) return null;
    var axes = {};
    sides.debug.sides.forEach(function (name) {
      var axis = String(name).replace(/[+-]/g, '');
      if (axis === 'X') axes[0] = true;
      if (axis === 'Y') axes[1] = true;
      if (axis === 'Z') axes[2] = true;
    });
    return axes;
  }

  function classifyMeshes(meshes, settings, cosmetic, setupAxes) {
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
      var skipFaces = cosmetic ? cosmetic.get(mesh) : null;
      (mesh.brep_faces || []).forEach(function (face, faceIndex) {
        // Cosmetic faces (edge breaks, thread faces, slivers) do not drive 3D surfacing.
        if (skipFaces && skipFaces.has(faceIndex)) return;
        var classified = classifyFace(pos, idx, face, settings);
        // A curved face whose extrusion axis is not along a detected setup direction
        // is a floor, ceiling, or broad curved surface, not a 2.5D wall.
        // Only broad faces are reclassified. Narrow horizontal edge fillets stay walls.
        if (classified.kind === 'wall' && setupAxes && !setupAxes[classified.axis] && classified.area > settings.minAreaIn2) {
          classified = { kind: 'freeform', area: classified.area };
        }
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


  // ---------------------------------------------------------------- cosmetic face filter
  // Programming time is charged per CAD face. Cosmetic faces are left out of that count:
  // small chamfers, tiny edge-break fillets and rounds, the small blend patches where
  // edge breaks meet, modeled-thread faces, and zero-area sliver faces.
  // Detection only. No prices or rates here.

  function faceFilterSettings() {
    var s = (typeof GCP_QUOTE_SETTINGS !== 'undefined' && GCP_QUOTE_SETTINGS) || {};
    if (typeof module === 'object' && module.exports) {
      try { s = require('./quote-settings.js'); } catch (err) { s = s || {}; }
    }
    function v(key, fallback) { return s[key] != null ? s[key] : fallback; }
    return {
      // Largest edge break (chamfer leg or fillet radius) treated as cosmetic.
      edgeBreakMaxIn: v('FACE_FILTER_EDGE_BREAK_MAX_IN', 0.06),
      // A planar face is off-axis when its normal is more than this many degrees from every axis.
      offAxisMinDeg: v('FACE_FILTER_OFF_AXIS_MIN_DEG', 15),
      // Zero-area sliver faces at or below this area are ignored.
      sliverAreaIn2: v('FACE_FILTER_SLIVER_AREA_IN2', 0.0005),
      planarDot: 0.99,
      // Fractional allowance on the fillet-radius limit for tessellation.
      radiusTol: v('FACE_FILTER_RADIUS_TOL', 0.05)
    };
  }

  function vSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function vDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function vCross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function vNorm(a) { var l = Math.hypot(a[0], a[1], a[2]); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : null; }
  function vertexKey(p) { return Math.round(p[0] * 1e5) + ',' + Math.round(p[1] * 1e5) + ',' + Math.round(p[2] * 1e5); }

  function buildFilterFaces(meshes) {
    var faces = [];
    var edgeOwners = new Map();
    meshes.forEach(function (mesh, meshIndex) {
      var pos = mesh.attributes.position.array;
      var idx = mesh.index.array;
      (mesh.brep_faces || []).forEach(function (bf) {
        var f = { id: faces.length, meshIndex: meshIndex, first: bf.first, last: bf.last, tris: [], area: 0, wsum: [0, 0, 0], edges: new Map() };
        for (var t = bf.first; t <= bf.last; t++) {
          var P = [];
          for (var k = 0; k < 3; k++) {
            var i = idx[t * 3 + k] * 3;
            P.push([pos[i], pos[i + 1], pos[i + 2]]);
          }
          var n = vCross(vSub(P[1], P[0]), vSub(P[2], P[0]));
          var len = Math.hypot(n[0], n[1], n[2]);
          var tri = { P: P, n: len > 1e-12 ? [n[0] / len, n[1] / len, n[2] / len] : null, area: len / 2 };
          f.tris.push(tri);
          f.area += tri.area;
          if (tri.n) for (var c = 0; c < 3; c++) f.wsum[c] += tri.n[c] * tri.area;
          for (var e = 0; e < 3; e++) {
            var ka = vertexKey(P[e]);
            var kb = vertexKey(P[(e + 1) % 3]);
            var ek = ka < kb ? ka + '|' + kb : kb + '|' + ka;
            var fe = f.edges.get(ek);
            if (fe) fe.count++;
            else f.edges.set(ek, { count: 1, len: Math.hypot.apply(null, vSub(P[e], P[(e + 1) % 3])), a: ka, b: kb });
            if (!edgeOwners.has(ek)) edgeOwners.set(ek, []);
            var owners = edgeOwners.get(ek);
            if (owners.indexOf(f.id) === -1) owners.push(f.id);
          }
        }
        faces.push(f);
      });
    });
    var adj = faces.map(function () { return []; });
    edgeOwners.forEach(function (ids) {
      for (var a = 0; a < ids.length; a++) {
        for (var b = 0; b < ids.length; b++) {
          if (a !== b && adj[ids[a]].indexOf(ids[b]) === -1) adj[ids[a]].push(ids[b]);
        }
      }
    });
    faces.forEach(function (f) {
      var ns = f.tris.filter(function (t) { return t.n; }).map(function (t) { return t.n; });
      f.avg = vNorm(f.wsum) || [0, 0, 1];
      f.planar = ns.length > 0 && ns.every(function (n) { return vDot(n, ns[0]) >= 0.99; });
      // Largest angle between any two sampled triangle normals.
      var spread = 0;
      var step = Math.max(1, Math.floor(ns.length / 48));
      for (var i = 0; i < ns.length; i += step) {
        for (var j = i + step; j < ns.length; j += step) {
          var ang = Math.acos(Math.max(-1, Math.min(1, vDot(ns[i], ns[j])))) * 180 / Math.PI;
          if (ang > spread) spread = ang;
        }
      }
      f.spread = spread;
      f.axisOff = Math.acos(Math.min(1, Math.max(Math.abs(f.avg[0]), Math.abs(f.avg[1]), Math.abs(f.avg[2])))) * 180 / Math.PI;
      // Boundary = edges used by one triangle of this face. Strip width = 2 * area / boundary length.
      var boundary = [];
      f.edges.forEach(function (e) { if (e.count === 1) boundary.push(e); });
      var perim = boundary.reduce(function (sum, e) { return sum + e.len; }, 0);
      f.stripWidth = perim > 0 ? 2 * f.area / perim : 0;
      var parent = new Map();
      function find(x) {
        while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); }
        return x;
      }
      boundary.forEach(function (e) {
        if (!parent.has(e.a)) parent.set(e.a, e.a);
        if (!parent.has(e.b)) parent.set(e.b, e.b);
        parent.set(find(e.a), find(e.b));
      });
      var loops = new Set();
      boundary.forEach(function (e) { loops.add(find(e.a)); });
      f.boundaryLoops = loops.size;
      f.adj = adj[f.id];
    });
    return faces;
  }


  // Fit a cylinder to a curved face. Returns null when the face is not cylindrical
  // (cones, spheres, and other curved patches), so those keep the strip-width rule.
  function cylinderFit(face) {
    var normals = [];
    face.tris.forEach(function (t) { if (t.n) normals.push(t.n); });
    if (normals.length < 3) return null;
    var C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    normals.forEach(function (n) {
      for (var i = 0; i < 3; i++) for (var j = 0; j < 3; j++) C[i][j] += n[i] * n[j];
    });
    var axis = smallestEigenvector(C);
    if (!axis) return null;
    var tmp = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    var u = vNorm(vCross(axis, tmp));
    if (!u) return null;
    var v = vCross(axis, u);
    var seen = {};
    var pts = [];
    face.tris.forEach(function (t) {
      t.P.forEach(function (p) {
        var key = vertexKey(p);
        if (seen[key]) return;
        seen[key] = true;
        pts.push([vDot(p, u), vDot(p, v)]);
      });
    });
    if (pts.length < 3) return null;
    var fit = circleFit(pts);
    if (!fit) return null;
    // Cylindrical when every projected point lies on the circle within a small tolerance.
    var tol = Math.max(0.0015, fit.radius * 0.02);
    if (fit.err > tol) return null;
    // Cylinder normals are perpendicular to the axis. Cone and sphere normals are not.
    var maxDot = 0;
    normals.forEach(function (n) {
      maxDot = Math.max(maxDot, Math.abs(vDot(n, axis)));
    });
    if (maxDot > 0.02) return null;
    var center = [
      u[0] * fit.cx + v[0] * fit.cy,
      u[1] * fit.cx + v[1] * fit.cy,
      u[2] * fit.cx + v[2] * fit.cy
    ];
    return { radius: fit.radius, axis: axis, err: fit.err, center: center };
  }

  function smallestEigenvector(C) {
    var a = C.map(function (row) { return row.slice(); });
    var v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    for (var iter = 0; iter < 40; iter++) {
      var p = 0, q = 1, max = Math.abs(a[0][1]);
      if (Math.abs(a[0][2]) > max) { p = 0; q = 2; max = Math.abs(a[0][2]); }
      if (Math.abs(a[1][2]) > max) { p = 1; q = 2; max = Math.abs(a[1][2]); }
      if (max < 1e-16) break;
      var app = a[p][p], aqq = a[q][q], apq = a[p][q];
      var tau = (aqq - app) / (2 * apq);
      var t = (tau >= 0 ? 1 : -1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
      var c = 1 / Math.sqrt(1 + t * t), s = t * c;
      var k, aik, aqk, akp, akq, vip, viq;
      for (k = 0; k < 3; k++) {
        aik = a[p][k]; aqk = a[q][k];
        a[p][k] = c * aik - s * aqk;
        a[q][k] = s * aik + c * aqk;
      }
      for (k = 0; k < 3; k++) {
        akp = a[k][p]; akq = a[k][q];
        a[k][p] = c * akp - s * akq;
        a[k][q] = s * akp + c * akq;
      }
      for (k = 0; k < 3; k++) {
        vip = v[k][p]; viq = v[k][q];
        v[k][p] = c * vip - s * viq;
        v[k][q] = s * vip + c * viq;
      }
    }
    var ev = [a[0][0], a[1][1], a[2][2]];
    var m = 0;
    if (ev[1] < ev[m]) m = 1;
    if (ev[2] < ev[m]) m = 2;
    return vNorm([v[0][m], v[1][m], v[2][m]]);
  }

  function circleFit(pts) {
    var sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0, n = pts.length;
    pts.forEach(function (pt) {
      var x = pt[0], y = pt[1], z = x * x + y * y;
      sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z;
    });
    var A = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
    var b = [-sxz, -syz, -sz];
    function det(M) {
      return M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
    }
    var D = det(A);
    if (Math.abs(D) < 1e-18) return null;
    function replaced(col) {
      return A.map(function (row, i) { return row.map(function (val, j) { return j === col ? b[i] : val; }); });
    }
    var d = det(replaced(0)) / D, e = det(replaced(1)) / D, f = det(replaced(2)) / D;
    var cx = -d / 2, cy = -e / 2;
    var r2 = cx * cx + cy * cy - f;
    if (!(r2 > 0)) return null;
    var radius = Math.sqrt(r2);
    var err = 0;
    pts.forEach(function (pt) {
      err = Math.max(err, Math.abs(Math.hypot(pt[0] - cx, pt[1] - cy) - radius));
    });
    return { radius: radius, err: err, cx: cx, cy: cy };
  }

  function classifyCosmeticFaces(meshes) {
    var cfg = faceFilterSettings();
    var faces = buildFilterFaces(meshes);
    var maxBreak = cfg.edgeBreakMaxIn;
    // 45-degree chamfer of leg c has face width c*sqrt(2); 5% allowance for tessellation.
    var chamferWidthMax = maxBreak * Math.SQRT2 * 1.05;
    // A 90-degree fillet of radius r has arc width r*pi/2.
    var filletWidthMax = maxBreak * Math.PI / 2 * 1.05;
    var role = faces.map(function () { return null; });

    faces.forEach(function (f) {
      if (f.area <= cfg.sliverAreaIn2) { role[f.id] = 'sliver'; return; }
      if (f.planar) {
        if (f.axisOff >= cfg.offAxisMinDeg && f.stripWidth <= chamferWidthMax) role[f.id] = 'chamfer';
        return;
      }
      // Open curved strips (normal spread up to about 120 degrees): edge fillets, rounds,
      // and conical chamfers around curved edges. Wrapped faces (hole and boss walls,
      // counterbore walls) spread about 170-180 degrees and stay counted.
      // A cylindrical fillet is cosmetic only when its fitted radius is at most the
      // edge-break limit plus a small mesh allowance. Strip width alone is not enough:
      // a shallow arc of a larger radius can still be a narrow strip.
      if (f.spread <= 120 && f.stripWidth <= filletWidthMax) {
        var cyl = cylinderFit(f);
        if (!cyl || cyl.radius <= maxBreak * (1 + cfg.radiusTol)) role[f.id] = 'fillet';
      }
    });

    // Blend patches where edge breaks meet: small faces whose every neighbor is cosmetic.
    var patchAreaMax = Math.PI * maxBreak * maxBreak;
    for (var pass = 0; pass < 3; pass++) {
      var changed = false;
      faces.forEach(function (f) {
        if (role[f.id] || !f.adj.length || f.area > patchAreaMax) return;
        var allCosmetic = f.adj.every(function (j) { return !!role[j]; });
        if (allCosmetic) { role[f.id] = 'blend'; changed = true; }
      });
      if (!changed) break;
    }

    // Modeled threads. Thread faces touch each other (not through ordinary faces) and form
    // a helical band around one axis: most of the cluster's area has normals tilted
    // 15-60 degrees out of the plane perpendicular to that axis.
    var cand = faces.filter(function (f) {
      if (role[f.id] === 'sliver') return true;
      if (f.planar) return false;
      // Wrapped walls (hole, boss, counterbore) stay out unless they are tilted like a helix.
      if (f.spread > 120 && f.axisOff < cfg.offAxisMinDeg) return false;
      if (role[f.id]) return true;
      // A helical thread flank is a long narrow strip.
      return f.stripWidth <= 2 * maxBreak && f.boundaryLoops <= 1;
    });
    var candSet = new Set(cand.map(function (f) { return f.id; }));
    var seen = new Set();
    var threadClusters = [];
    cand.forEach(function (start) {
      if (seen.has(start.id)) return;
      var stack = [start.id];
      var cluster = [];
      seen.add(start.id);
      while (stack.length) {
        var id = stack.pop();
        cluster.push(id);
        faces[id].adj.forEach(function (j) {
          if (candSet.has(j) && !seen.has(j)) { seen.add(j); stack.push(j); }
        });
      }
      if (cluster.length >= 4) threadClusters.push(cluster);
    });
    var threads = [];
    threadClusters.forEach(function (cluster) {
      var best = null;
      for (var axis = 0; axis < 3; axis++) {
        var total = 0;
        var tilted = 0;
        cluster.forEach(function (id) {
          faces[id].tris.forEach(function (t) {
            if (!t.n) return;
            total += t.area;
            var tilt = Math.asin(Math.min(1, Math.abs(t.n[axis]))) * 180 / Math.PI;
            if (tilt >= 15 && tilt <= 60) tilted += t.area;
          });
        });
        if (!best || tilted > best.tilted) best = { axis: axis, total: total, tilted: tilted };
      }
      if (!best || best.total <= 0 || best.tilted / best.total < 0.6) return;
      // Helix evidence: sliver faces left by the thread, or a wrapped thread face whose
      // normals tilt out of the axis plane. Plain chains of edge rounds are not threads.
      var evidence = cluster.some(function (id) {
        var f = faces[id];
        return role[id] === 'sliver' || (!f.planar && f.spread > 140 && f.axisOff >= cfg.offAxisMinDeg);
      });
      if (!evidence) return;
      cluster.forEach(function (id) { if (!role[id]) role[id] = 'thread'; });
      threads.push({ faces: cluster.length, axis: best.axis });
    });

    var counts = { chamfer: 0, fillet: 0, blend: 0, thread: 0, sliver: 0 };
    role.forEach(function (r) { if (r) counts[r]++; });
    return { faces: faces, role: role, counts: counts, threads: threads };
  }

  function filteredFaceCount(raw, counts) {
    if (!counts || raw < 1) return raw;
    var removed = counts.chamfer + counts.fillet + counts.blend + counts.thread + counts.sliver;
    return Math.max(1, raw - removed);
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
    var rawFaceCount = 0;
    meshes.forEach(function (mesh) {
      rawFaceCount += (mesh.brep_faces && mesh.brep_faces.length) || 0;
    });
    var cosmetic = null;
    var cosmeticByMesh = null;
    var faceFilter = null;
    try {
      cosmetic = classifyCosmeticFaces(meshes);
      cosmeticByMesh = new Map();
      var cursor = 0;
      meshes.forEach(function (mesh) {
        var set = new Set();
        (mesh.brep_faces || []).forEach(function (bf, i) {
          if (cosmetic.role[cursor + i]) set.add(i);
        });
        cursor += (mesh.brep_faces || []).length;
        cosmeticByMesh.set(mesh, set);
      });
      faceFilter = cosmetic.counts;
    } catch (err) {
      // If the filter fails, keep the raw count rather than under-count.
      cosmetic = null;
      cosmeticByMesh = null;
    }
    var sides = null;
    try {
      sides = detectMachinedSides(meshes);
    } catch (err) {
      // Detection failed: pricing must send the part to review, never fall back to a low count.
      sides = { detectionFailed: true };
    }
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
    // Turned round parts are hand quotes. Their outer cylinders are reached from a
    // radial side, so the detected setup axis is not the cylinder axis. Keep the
    // previous wall classification for those parts.
    var setupAxes = setupAxesFromSides(sides);
    var roundGuess = roundPartCheck({ bboxIn: bboxIn, vertices: vertices, sides: sides, has_3d_surfacing: false });
    if (roundGuess.isRound) setupAxes = null;
    var surfacing = classifyMeshes(meshes, settings, cosmeticByMesh, setupAxes);
    var timing = null;
    try {
      timing = measureTimingFeatures(meshes);
      if (timing) {
        try {
          var extra = measurePlateAndHoleFaces(meshes);
          timing.nonHoleFaceCount = extra.nonHoleFaceCount;
          timing.plate = extra.plate;
        } catch (err2) {
          // Optional; pricing falls back when these are missing.
        }
      }
    } catch (err) {
      // Timing measurements are optional; pricing falls back when they are missing.
      timing = null;
    }
    return {
      sides: sides,
      bboxIn: bboxIn,
      min: min,
      max: max,
      volumeIn3: Math.abs(volume),
      surfaceAreaIn2: area,
      faceCount: filteredFaceCount(faceCount, faceFilter),
      rawFaceCount: faceCount,
      cosmeticFaces: faceFilter,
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
      freeform_faces: surfacing.freeform_faces,
      timing: timing
    };
  }

  // ---------------------------------------------------------------- machined sides
  // Which of the six bounding-box sides (+X, -X, +Y, -Y, +Z, -Z) carry machined
  // features, using a minimum set cover over the sides that can reach each feature.
  // Detection only. No prices or rates here.

  var SIDE_DIRS = [
    [1, 0, 0], [-1, 0, 0],
    [0, 1, 0], [0, -1, 0],
    [0, 0, 1], [0, 0, -1]
  ];
  var SIDE_NAMES = ['+X', '-X', '+Y', '-Y', '+Z', '-Z'];

  function sideSettings() {
    var s = (typeof GCP_QUOTE_SETTINGS !== 'undefined' && GCP_QUOTE_SETTINGS) || {};
    if (typeof module === 'object' && module.exports) {
      try { s = require('./quote-settings.js'); } catch (err) { s = s || {}; }
    }
    function v(key, fallback) { return s[key] != null ? s[key] : fallback; }
    return {
      // Chamfer, fillet, and blend faces whose narrowest width is at or below this are edge breaks.
      edgeBreakMaxWidthIn: v('EDGE_BREAK_MAX_WIDTH_IN', 0.06),
      stockTolIn: v('SIDE_STOCK_PLANE_TOL_IN', 0.002),
      axisDot: 0.99,
      unassignedShareMax: v('SIDE_UNASSIGNED_SHARE_MAX', 0.05),
      budgetMs: v('SIDE_DETECTION_BUDGET_MS', 200),
      // Longest sideways reach a tool is assumed to have from the stock boundary on a side.
      maxReachIn: v('MAX_REACH_IN', 2.0),
      sharpCornerMinRadiusIn: v('SHARP_CORNER_MIN_RADIUS_IN', 0.031),
      sharpCornerMinWallHeightIn: v('SHARP_CORNER_MIN_WALL_HEIGHT_IN', 0.03),
      sharpCornerSliverAreaIn2: v('SHARP_CORNER_SLIVER_AREA_IN2', 0.002),
      holeMaxDepthToDiameter: v('HOLE_MAX_DEPTH_TO_DIAMETER', 10),
      pocketMaxDepthToWidth: v('POCKET_MAX_DEPTH_TO_WIDTH', 4),
      // Planar faces whose normals are more than 8 degrees off every axis.
      offAxisShareMax: v('SIDE_OFF_AXIS_SHARE_MAX', 0.30),
      maxSamplesPerFace: 12
    };
  }

  function buildSideMesh(meshes) {
    var tris = [];
    var faces = [];
    var min = [Infinity, Infinity, Infinity];
    var max = [-Infinity, -Infinity, -Infinity];
    var missingFaces = false;
    meshes.forEach(function (mesh) {
      var pos = mesh.attributes.position.array;
      var idx = mesh.index.array;
      var base = tris.length;
      for (var i = 0; i < pos.length; i += 3) {
        for (var k = 0; k < 3; k++) {
          if (pos[i + k] < min[k]) min[k] = pos[i + k];
          if (pos[i + k] > max[k]) max[k] = pos[i + k];
        }
      }
      for (var t = 0; t < idx.length; t += 3) {
        var a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
        var A = [pos[a], pos[a + 1], pos[a + 2]];
        var B = [pos[b], pos[b + 1], pos[b + 2]];
        var C = [pos[c], pos[c + 1], pos[c + 2]];
        var e1 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
        var e2 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
        var n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        var len = Math.hypot(n[0], n[1], n[2]);
        tris.push({
          A: A, B: B, C: C,
          n: len > 1e-12 ? [n[0] / len, n[1] / len, n[2] / len] : null,
          area: len / 2,
          face: -1,
          min: [Math.min(A[0], B[0], C[0]), Math.min(A[1], B[1], C[1]), Math.min(A[2], B[2], C[2])],
          max: [Math.max(A[0], B[0], C[0]), Math.max(A[1], B[1], C[1]), Math.max(A[2], B[2], C[2])]
        });
      }
      var brep = mesh.brep_faces || [];
      if (!brep.length) missingFaces = true;
      brep.forEach(function (bf) {
        var face = { tris: [], area: 0 };
        for (var t2 = bf.first; t2 <= bf.last; t2++) {
          var tri = tris[base + t2];
          if (!tri) continue;
          tri.face = faces.length;
          face.tris.push(base + t2);
          face.area += tri.area;
        }
        faces.push(face);
      });
    });
    return { tris: tris, faces: faces, min: min, max: max, missingFaces: missingFaces };
  }

  // Nearest hit distance along an axis-aligned dir from origin, or Infinity.
  // Every triangle is tested (with a slab reject on the two perpendicular axes).
  function rayHit(model, origin, dir, tMin) {
    var best = Infinity;
    var axis = 0;
    for (var k = 0; k < 3; k++) if (dir[k] !== 0) axis = k;
    var u = (axis + 1) % 3, v = (axis + 2) % 3;
    var tris = model.tris;
    for (var ti = 0; ti < tris.length; ti++) {
      var tri = tris[ti];
      if (origin[u] < tri.min[u] - 1e-9 || origin[u] > tri.max[u] + 1e-9) continue;
      if (origin[v] < tri.min[v] - 1e-9 || origin[v] > tri.max[v] + 1e-9) continue;
      var t = rayTriangle(origin, dir, tri);
      if (t > tMin && t < best) best = t;
    }
    return best;
  }

  function rayTriangle(o, d, tri) {
    var e1x = tri.B[0] - tri.A[0], e1y = tri.B[1] - tri.A[1], e1z = tri.B[2] - tri.A[2];
    var e2x = tri.C[0] - tri.A[0], e2y = tri.C[1] - tri.A[1], e2z = tri.C[2] - tri.A[2];
    var px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
    var det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-14) return Infinity;
    var inv = 1 / det;
    var tx = o[0] - tri.A[0], ty = o[1] - tri.A[1], tz = o[2] - tri.A[2];
    var u = (tx * px + ty * py + tz * pz) * inv;
    if (u < -1e-9 || u > 1 + 1e-9) return Infinity;
    var qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    var v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
    if (v < -1e-9 || u + v > 1 + 1e-9) return Infinity;
    return (e2x * qx + e2y * qy + e2z * qz) * inv;
  }

  function faceGeometry(model, face, cfg) {
    var normals = [];
    var wsum = [0, 0, 0];
    var fmin = [Infinity, Infinity, Infinity];
    var fmax = [-Infinity, -Infinity, -Infinity];
    face.tris.forEach(function (ti) {
      var tri = model.tris[ti];
      if (!tri.n) return;
      normals.push(tri);
      for (var k = 0; k < 3; k++) {
        wsum[k] += tri.n[k] * tri.area;
        if (tri.min[k] < fmin[k]) fmin[k] = tri.min[k];
        if (tri.max[k] > fmax[k]) fmax[k] = tri.max[k];
      }
    });
    var len = Math.hypot(wsum[0], wsum[1], wsum[2]);
    var avg = len > 1e-12 ? [wsum[0] / len, wsum[1] / len, wsum[2] / len] : [0, 0, 1];
    var planar = normals.length > 0;
    for (var i = 1; i < normals.length && planar; i++) {
      var d = normals[i].n[0] * normals[0].n[0] + normals[i].n[1] * normals[0].n[1] + normals[i].n[2] * normals[0].n[2];
      if (d < cfg.axisDot) planar = false;
    }
    var axis = -1;
    if (planar) {
      for (var a = 0; a < 3; a++) if (Math.abs(avg[a]) >= cfg.axisDot) axis = a;
    }
    var ext = [0, 1, 2].map(function (k) { return fmax[k] - fmin[k]; });
    var length = Math.max(ext[0], ext[1], ext[2]);
    return {
      planar: planar,
      axis: axis,
      avg: avg,
      min: fmin,
      max: fmax,
      length: length,
      width: length > 1e-9 ? face.area / length : 0,
      area: face.area
    };
  }

  function stockSide(model, g, cfg) {
    if (!g.planar || g.axis < 0) return -1;
    var a = g.axis;
    if (g.avg[a] > 0 && Math.abs(g.min[a] - model.max[a]) <= cfg.stockTolIn && Math.abs(g.max[a] - model.max[a]) <= cfg.stockTolIn) return a * 2;
    if (g.avg[a] < 0 && Math.abs(g.max[a] - model.min[a]) <= cfg.stockTolIn && Math.abs(g.min[a] - model.min[a]) <= cfg.stockTolIn) return a * 2 + 1;
    return -1;
  }

  function touchesStockEdge(model, g, cfg) {
    var on = 0;
    for (var a = 0; a < 3; a++) {
      if (Math.abs(g.min[a] - model.min[a]) <= cfg.stockTolIn || Math.abs(g.max[a] - model.max[a]) <= cfg.stockTolIn) on++;
    }
    return on;
  }

  // Sample points on a face: triangle centroids, capped per face.
  function faceSamples(model, face, cap) {
    var out = [];
    var n = face.tris.length;
    var stride = Math.max(1, Math.ceil(n / cap));
    for (var i = 0; i < n; i += stride) {
      var tri = model.tris[face.tris[i]];
      if (!tri.n || tri.area < 1e-12) continue;
      out.push({
        p: [(tri.A[0] + tri.B[0] + tri.C[0]) / 3, (tri.A[1] + tri.B[1] + tri.C[1]) / 3, (tri.A[2] + tri.B[2] + tri.C[2]) / 3],
        n: tri.n
      });
    }
    return out;
  }


  function rayHitAny(model, origin, dir, tMin) {
    var best = Infinity;
    for (var ti = 0; ti < model.tris.length; ti++) {
      var t = rayTriangle(origin, dir, model.tris[ti]);
      if (t > tMin && t < best) best = t;
    }
    return best;
  }

  function faceCentroid(face) {
    var c = [0, 0, 0], n = [0, 0, 0], a = 0;
    face.tris.forEach(function (t) {
      if (!t.n) return;
      var p = [0, 1, 2].map(function (k) { return (t.P[0][k] + t.P[1][k] + t.P[2][k]) / 3; });
      for (var k = 0; k < 3; k++) {
        c[k] += p[k] * t.area;
        n[k] += t.n[k] * t.area;
      }
      a += t.area;
    });
    if (!(a > 0)) return null;
    var avg = vNorm(n);
    if (!avg) {
      var tri = null;
      face.tris.forEach(function (t) { if (!tri && t.n) tri = t; });
      avg = tri ? tri.n : null;
    }
    return { p: [c[0] / a, c[1] / a, c[2] / a], n: avg };
  }

  function angleToNearestAxisDeg(axis) {
    var m = Math.max(Math.abs(axis[0]), Math.abs(axis[1]), Math.abs(axis[2]));
    return Math.acos(Math.max(-1, Math.min(1, m))) * 180 / Math.PI;
  }

  function angleBetweenDeg(a, b) {
    var d = Math.max(-1, Math.min(1, vDot(a, b)));
    return Math.acos(d) * 180 / Math.PI;
  }

  // Small internal holes whose axis is off the six main directions.
  // A qualifying hole adds one setup per direction instead of an undercut.
  function detectAngledHoles(meshes) {
    var faces = buildFilterFaces(meshes);
    var model = buildSideMesh(meshes);
    var diag = Math.hypot(model.max[0] - model.min[0], model.max[1] - model.min[1], model.max[2] - model.min[2]) || 1;
    var eps = Math.max(2e-4, diag * 2e-4);
    var holes = [];
    var claimed = {};
    var curvedReview = false;
    var deepReview = false;
    var maxReach = sideSettings().maxReachIn;

    faces.forEach(function (f) {
      if (f.planar || f.spread < 140) return;
      var fit = cylinderFit(f);
      if (!fit || !fit.center) return;
      if (fit.radius * 2 > 1.0) return;
      if (angleToNearestAxisDeg(fit.axis) <= 5) return;
      var c = null;
      f.tris.forEach(function (t) {
        if (c || !t.n || t.area < 1e-12) return;
        c = {
          p: [0, 1, 2].map(function (k) { return (t.P[0][k] + t.P[1][k] + t.P[2][k]) / 3; }),
          n: t.n
        };
      });
      if (!c || !c.n) return;
      var rel = vSub(c.p, fit.center);
      var along = vDot(rel, fit.axis);
      var radial = vSub(rel, [fit.axis[0] * along, fit.axis[1] * along, fit.axis[2] * along]);
      var radialLen = Math.hypot(radial[0], radial[1], radial[2]);
      if (!(radialLen > 1e-8) || vDot(c.n, radial) / radialLen >= -0.2) return;
      var step = Math.min(0.01, fit.radius * 0.25);
      var start = [c.p[0] + c.n[0] * step, c.p[1] + c.n[1] * step, c.p[2] + c.n[2] * step];
      var openPos = rayHitAny(model, start, fit.axis, eps) === Infinity;
      var openNeg = rayHitAny(model, start, [-fit.axis[0], -fit.axis[1], -fit.axis[2]], eps) === Infinity;
      if (!openPos && !openNeg) return;

      var axial = [];
      f.tris.forEach(function (t) {
        t.P.forEach(function (p) { axial.push(vDot(vSub(p, fit.center), fit.axis)); });
      });
      var aMin = Math.min.apply(null, axial);
      var aMax = Math.max.apply(null, axial);

      function neighborsAt(endAxial) {
        var other = endAxial === aMax ? aMin : aMax;
        var out = [];
        f.adj.forEach(function (j) {
          var cc = faceCentroid(faces[j]);
          if (!cc) return;
          var pos = vDot(vSub(cc.p, fit.center), fit.axis);
          if (Math.abs(pos - endAxial) <= Math.abs(pos - other) + 1e-6) out.push(j);
        });
        return out;
      }

      function entryPlanes(endAxial) {
        var found = [];
        var seen = {};
        var stack = neighborsAt(endAxial).slice();
        var guard = 0;
        while (stack.length && guard < 40) {
          guard++;
          var j = stack.pop();
          if (seen[j] || j === f.id) continue;
          seen[j] = true;
          var n = faces[j];
          if (n.planar) {
            found.push(n);
            continue;
          }
          n.adj.forEach(function (k) {
            if (k !== f.id && !seen[k]) stack.push(k);
          });
        }
        return found;
      }

      function perpendicular(planes) {
        var limit = Math.cos(3 * Math.PI / 180);
        return planes.some(function (n) {
          return Math.abs(vDot(n.avg, fit.axis)) >= limit;
        });
      }

      var through = openPos && openNeg;
      var ok = false;
      var drillDirs = [];
      var bothEnds = false;
      if (through) {
        var posOk = perpendicular(entryPlanes(aMax));
        var negOk = perpendicular(entryPlanes(aMin));
        ok = posOk || negOk;
        if (posOk && negOk) bothEnds = true;
        else if (posOk) drillDirs = [fit.axis.slice()];
        else if (negOk) drillDirs = [[-fit.axis[0], -fit.axis[1], -fit.axis[2]]];
      } else {
        var entryEnd = openPos ? aMax : aMin;
        ok = perpendicular(entryPlanes(entryEnd));
        drillDirs = [openPos ? fit.axis.slice() : [-fit.axis[0], -fit.axis[1], -fit.axis[2]]];
      }
      if (!ok) {
        // Off-axis hole with no perpendicular flat entry at either open end.
        // Do not drop it: it needs a special setup and goes to review.
        curvedReview = true;
        return;
      }
      if (aMax - aMin > maxReach) deepReview = true;

      var related = [f.id];
      f.adj.forEach(function (j) {
        var n = faces[j];
        if (n.planar) {
          // Flat bottom of a blind hole, or a small annular shoulder.
          if (n.area <= Math.PI * 0.5 * 0.5 && Math.abs(vDot(n.avg, fit.axis)) >= Math.cos(3 * Math.PI / 180)) related.push(j);
          return;
        }
        var nf = cylinderFit(n);
        if (nf && nf.radius * 2 <= 1.0 && angleBetweenDeg(nf.axis, fit.axis) <= 3) related.push(j);
        else if (!nf && n.spread <= 120) related.push(j);
      });
      related.forEach(function (id) { claimed[id] = true; });
      holes.push({ axis: fit.axis, drillDirs: drillDirs, bothEnds: bothEnds });
    });

    var directed = [];
    var either = [];
    holes.forEach(function (h) {
      if (h.bothEnds) either.push(h);
      else directed.push(h);
    });
    var clusters = [];
    directed.forEach(function (h) {
      var dir = h.drillDirs[0];
      var found = null;
      clusters.forEach(function (cl) {
        if (angleBetweenDeg(cl.dir, dir) <= 3) found = cl;
      });
      if (!found) {
        found = { dir: dir, holes: [] };
        clusters.push(found);
      }
      found.holes.push(h);
    });
    either.forEach(function (h) {
      var joined = false;
      clusters.forEach(function (cl) {
        if (joined) return;
        var a = angleBetweenDeg(cl.dir, h.axis);
        if (a <= 3 || a >= 177) {
          cl.holes.push(h);
          joined = true;
        }
      });
      if (!joined) clusters.push({ dir: h.axis, holes: [h] });
    });
    return { groups: clusters.length, faces: claimed, holes: holes.length, curvedReview: curvedReview, deepReview: deepReview };
  }



  function edgeVertex(key) {
    return key.split(',').map(function (v) { return Number(v) / 1e5; });
  }

  function triangleOnEdge(face, edge) {
    for (var i = 0; i < face.tris.length; i++) {
      var t = face.tris[i];
      if (!t.n) continue;
      var hits = 0;
      for (var k = 0; k < 3; k++) if (vertexKey(t.P[k]) === edge.a || vertexKey(t.P[k]) === edge.b) hits++;
      if (hits >= 2) return t;
    }
    return null;
  }

  function otherPoint(tri, edge) {
    for (var k = 0; k < 3; k++) {
      var key = vertexKey(tri.P[k]);
      if (key !== edge.a && key !== edge.b) return tri.P[k];
    }
    return null;
  }

  function sharedBoundaryEdges(a, b) {
    var out = [];
    a.edges.forEach(function (e, k) {
      if (e.count === 1 && b.edges.has(k) && b.edges.get(k).count === 1) out.push(e);
    });
    return out;
  }

  function edgeConcave(a, b, edge) {
    var ta = triangleOnEdge(a, edge);
    var tb = triangleOnEdge(b, edge);
    if (!ta || !tb) return false;
    var pa = otherPoint(ta, edge);
    var pb = otherPoint(tb, edge);
    if (!pa || !pb) return false;
    return vDot(ta.n, vSub(pb, pa)) > 1e-6 || vDot(tb.n, vSub(pa, pb)) > 1e-6;
  }

  function edgeAxis(edge) {
    var p0 = edgeVertex(edge.a), p1 = edgeVertex(edge.b);
    var d = vSub(p1, p0);
    var len = Math.hypot(d[0], d[1], d[2]);
    if (!(len > 1e-6)) return -1;
    var best = 0;
    for (var k = 1; k < 3; k++) if (Math.abs(d[k]) > Math.abs(d[best])) best = k;
    return Math.abs(d[best]) / len >= 0.99 ? best : -1;
  }

  function wallParallelToAxis(face, axis) {
    var ns = [];
    face.tris.forEach(function (t) { if (t.n) ns.push(t.n); });
    if (!ns.length) return false;
    return ns.every(function (n) { return Math.abs(n[axis]) <= 0.15; });
  }

  function faceExtent(face, axis) {
    var lo = Infinity, hi = -Infinity;
    face.tris.forEach(function (t) {
      t.P.forEach(function (p) {
        if (p[axis] < lo) lo = p[axis];
        if (p[axis] > hi) hi = p[axis];
      });
    });
    return hi - lo;
  }

  function faceOnDirection(face) {
    if (!face.planar) return -1;
    for (var d = 0; d < 6; d++) {
      if (vDot(face.avg, SIDE_DIRS[d]) >= 0.99) return d;
    }
    return -1;
  }

  // Sharp concave corners between walls parallel to a tool axis cannot be cut
  // by the side of an end mill coming along that axis.
  function detectSharpCorners(meshes, features, debugFaces, cfg) {
    var faces = buildFilterFaces(meshes);
    var byId = {};
    features.forEach(function (f) { byId[f.face] = f; });
    var role = {};
    debugFaces.forEach(function (f) { role[f.face] = f.role; });
    var minRadius = cfg.sharpCornerMinRadiusIn;
    var minHeight = cfg.sharpCornerMinWallHeightIn;
    var sliver = cfg.sharpCornerSliverAreaIn2;
    var marked = {};
    var floorAxis = -1;
    var floorArea = 0;
    faces.forEach(function (face) {
      if (!face.planar || !face.avg) return;
      for (var k = 0; k < 3; k++) {
        if (Math.abs(face.avg[k]) > 0.99 && face.area > floorArea) {
          floorArea = face.area;
          floorAxis = k;
        }
      }
    });
    function floorToWall(a, b, axis) {
      if (floorAxis < 0 || axis === floorAxis) return false;
      return Math.abs(a.avg[floorAxis]) > 0.9 || Math.abs(b.avg[floorAxis]) > 0.9;
    }

    function usableWall(face, axis) {
      if (!face || !byId[face.id]) return false;
      if (role[face.id] === 'edge_break' || role[face.id] === 'stock') return false;
      if (face.area <= sliver) return false;
      if (!face.planar) return false;
      if (!wallParallelToAxis(face, axis)) return false;
      if (faceExtent(face, axis) <= minHeight) return false;
      return true;
    }

    function mark(face, axis) {
      if (!marked[face.id]) marked[face.id] = {};
      marked[face.id][axis] = true;
    }

    function filletRadius(face) {
      var fit = cylinderFit(face);
      return fit ? fit.radius : null;
    }

    faces.forEach(function (a) {
      a.adj.forEach(function (j) {
        if (j <= a.id) return;
        var b = faces[j];
        sharedBoundaryEdges(a, b).forEach(function (edge) {
          var axis = edgeAxis(edge);
          if (axis < 0 || !edgeConcave(a, b, edge)) return;
          if (floorToWall(a, b, axis)) return;
          var aWall = usableWall(a, axis);
          var bWall = usableWall(b, axis);
          if (aWall && bWall) {
            mark(a, axis);
            mark(b, axis);
            return;
          }
          // A corner fillet between two walls. Small radius still counts as sharp.
          [[a, b], [b, a]].forEach(function (pair) {
            var wall = pair[0], fillet = pair[1];
            if (!usableWall(wall, axis)) return;
            if (fillet.planar) return;
            var radius = filletRadius(fillet);
            if (radius == null || radius >= minRadius) return;
            fillet.adj.forEach(function (k) {
              if (k === wall.id) return;
              var other = faces[k];
              if (!usableWall(other, axis)) return;
              var joins = sharedBoundaryEdges(fillet, other).some(function (e2) {
                return edgeAxis(e2) === axis && edgeConcave(fillet, other, e2);
              });
              if (joins) {
                mark(wall, axis);
                mark(other, axis);
              }
            });
          });
        });
      });
    });

    var note = false;
    var changed = [];
    Object.keys(marked).forEach(function (id) {
      var f = byId[id];
      var face = faces[id];
      if (!f || !face) return;
      var faceOn = faceOnDirection(face);
      // Only force a face-on setup when that wall is already visible face-on
      // and no other side direction can see it. A shoulder that is also open
      // to a perpendicular side (103603-1 foot steps) stays on the existing
      // setups and gets a note. Fin and slot walls that can only be seen
      // face-on still add that setup. Closed pockets and blocked slot walls
      // keep today's reach and get a note.
      var otherSide = (f.reach || []).some(function (d) { return d < 4 && d !== faceOn; });
      if (faceOn >= 0 && f.reach.indexOf(faceOn) !== -1 && !otherSide) {
        f.reach = [faceOn];
        changed.push(Number(id));
      } else {
        note = true;
      }
    });
    return { review: false, note: note, faces: changed };
  }


  function internalCylinder(face, fit) {
    var c = null;
    face.tris.forEach(function (t) {
      if (c || !t.n || t.area < 1e-12) return;
      c = { p: [0, 1, 2].map(function (k) { return (t.P[0][k] + t.P[1][k] + t.P[2][k]) / 3; }), n: t.n };
    });
    if (!c || !c.n || !fit.center) return false;
    var rel = vSub(c.p, fit.center);
    var along = vDot(rel, fit.axis);
    var radial = vSub(rel, [fit.axis[0] * along, fit.axis[1] * along, fit.axis[2] * along]);
    var radialLen = Math.hypot(radial[0], radial[1], radial[2]);
    return radialLen > 1e-8 && vDot(c.n, radial) / radialLen < -0.2;
  }

  function axialSpan(face, fit) {
    var lo = Infinity, hi = -Infinity;
    face.tris.forEach(function (t) {
      t.P.forEach(function (p) {
        var a = vDot(vSub(p, fit.center), fit.axis);
        if (a < lo) lo = a;
        if (a > hi) hi = a;
      });
    });
    return { lo: lo, hi: hi, depth: hi - lo };
  }

  function axisDistance(a, b) {
    var w = vSub(b.center, a.center);
    var along = vDot(w, a.axis);
    var perp = vSub(w, [a.axis[0] * along, a.axis[1] * along, a.axis[2] * along]);
    return Math.hypot(perp[0], perp[1], perp[2]);
  }

  function extentAlongNormal(face, dir) {
    var lo = Infinity, hi = -Infinity;
    face.tris.forEach(function (t) {
      t.P.forEach(function (p) {
        var a = vDot(p, dir);
        if (a < lo) lo = a;
        if (a > hi) hi = a;
      });
    });
    return hi - lo;
  }

  function planeMinWidth(face, n) {
    var pts = [];
    face.tris.forEach(function (t) { t.P.forEach(function (p) { pts.push(p); }); });
    var u = [1, 0, 0];
    if (Math.abs(vDot(u, n)) > 0.9) u = [0, 1, 0];
    var ux = vSub(u, [n[0] * vDot(u, n), n[1] * vDot(u, n), n[2] * vDot(u, n)]);
    var ul = Math.hypot(ux[0], ux[1], ux[2]) || 1;
    var U = [ux[0] / ul, ux[1] / ul, ux[2] / ul];
    var V = [n[1] * U[2] - n[2] * U[1], n[2] * U[0] - n[0] * U[2], n[0] * U[1] - n[1] * U[0]];
    var best = Infinity;
    for (var k = 0; k < 36; k++) {
      var ang = k * Math.PI / 36;
      var dx = [0, 1, 2].map(function (i) { return U[i] * Math.cos(ang) + V[i] * Math.sin(ang); });
      var lo = Infinity, hi = -Infinity;
      pts.forEach(function (p) {
        var a = vDot(p, dx);
        if (a < lo) lo = a;
        if (a > hi) hi = a;
      });
      if (hi - lo < best) best = hi - lo;
    }
    return best;
  }

  // Returns the hole diameter when a planar floor f is the flat bottom of a drilled
  // hole: every concave wall is an internal cylinder of one radius whose axis is
  // parallel to the floor normal, and the floor's narrow width matches that diameter.
  // Returns 0 otherwise (a real pocket floor).
  function holeBottomDiameter(f, walls, faces, width) {
    if (!walls.length || !f.avg) return 0;
    var radius = null;
    for (var i = 0; i < walls.length; i++) {
      var w = faces[walls[i]];
      if (w.planar) return 0;
      var fit = cylinderFit(w);
      if (!fit || !fit.axis || !(fit.radius > 1e-4)) return 0;
      if (!internalCylinder(w, fit)) return 0;
      if (Math.abs(vDot(fit.axis, f.avg)) < 0.999) return 0;
      if (radius === null) radius = fit.radius;
      else if (Math.abs(radius - fit.radius) > 0.002) return 0;
    }
    var diameter = radius * 2;
    if (Math.abs(width - diameter) > Math.max(0.004, diameter * 0.05)) return 0;
    // A hole bottom is round: its area is close to pi r^2. An annular counterbore
    // floor is smaller, so allow down to a quarter of the circle.
    var circle = Math.PI * radius * radius;
    if (f.area > circle * 1.1 || f.area < circle * 0.25) return 0;
    return diameter;
  }

  // ---------------------------------------------------------------- plate and hole-face measurements
  // Extra geometry for the private pricing service: plate-stock measurements and the
  // number of counted faces that are not hole faces. Measurements only.
  function measurePlateAndHoleFaces(meshes) {
    var faces = buildFilterFaces(meshes);
    var cosmeticRole = [];
    try { cosmeticRole = classifyCosmeticFaces(meshes).role || []; } catch (err) { cosmeticRole = []; }
    var mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    faces.forEach(function (f) {
      f.tris.forEach(function (t) {
        t.P.forEach(function (p) {
          for (var k = 0; k < 3; k++) { if (p[k] < mn[k]) mn[k] = p[k]; if (p[k] > mx[k]) mx[k] = p[k]; }
        });
      });
    });
    var bbox = [0, 1, 2].map(function (k) { return mx[k] - mn[k]; });
    var order = [0, 1, 2].sort(function (a, b) { return bbox[a] - bbox[b]; });
    var thin = order[0];
    var tol = 0.003;

    // Hole walls: internal cylinder groups whose angular span is at least 250 degrees.
    var cyls = [];
    faces.forEach(function (f) {
      if (f.planar || f.spread < 25) return;
      var fit = cylinderFit(f);
      if (!fit || !fit.center || !fit.axis) return;
      if (!internalCylinder(f, fit)) return;
      var span = axialSpan(f, fit);
      if (!(span.depth > 1e-5) || !(fit.radius > 1e-4)) return;
      cyls.push({ id: f.id, radius: fit.radius, axis: fit.axis, center: fit.center, ang: f.area / (fit.radius * span.depth) * 180 / Math.PI });
    });
    var used = {}, groups = [];
    cyls.forEach(function (a, i) {
      if (used[i]) return;
      used[i] = true;
      var g = [a], grew = true;
      while (grew) {
        grew = false;
        cyls.forEach(function (b, j) {
          if (used[j]) return;
          if (Math.abs(a.radius - b.radius) > 0.002) return;
          if (Math.abs(vDot(a.axis, b.axis)) < 0.999) return;
          if (axisDistance(a, b) > 0.01) return;
          used[j] = true; g.push(b); grew = true;
        });
      }
      groups.push(g);
    });
    var holeWall = {};
    var holeInfo = {};
    groups.forEach(function (g) {
      if (g.reduce(function (s, q) { return s + q.ang; }, 0) < 250) return;
      g.forEach(function (q) { holeWall[q.id] = true; holeInfo[q.id] = q; });
    });
    function onThinExtreme(f) {
      var lo = Infinity, hi = -Infinity;
      f.tris.forEach(function (t) { t.P.forEach(function (p) { if (p[thin] < lo) lo = p[thin]; if (p[thin] > hi) hi = p[thin]; }); });
      return (Math.abs(lo - mn[thin]) <= tol && Math.abs(hi - mn[thin]) <= tol) || (Math.abs(hi - mx[thin]) <= tol && Math.abs(lo - mx[thin]) <= tol);
    }
    // Hole floors: planar faces touching a hole wall, perpendicular to its axis, no bigger
    // than the hole's circle (counterbore floors and blind-hole bottoms). Stock faces excluded.
    var holeFloor = {};
    faces.forEach(function (f) {
      if (!f.planar) return;
      var best = null;
      f.adj.forEach(function (j) {
        if (!holeWall[j]) return;
        var q = holeInfo[j];
        if (Math.abs(vDot(f.avg, q.axis)) < 0.985) return;
        if (!best || q.radius > best.radius) best = q;
      });
      if (!best) return;
      if (f.area > Math.PI * best.radius * best.radius * 1.2) return;
      if (Math.abs(f.avg[thin]) > 0.985 && onThinExtreme(f)) return;
      holeFloor[f.id] = true;
    });
    var nonHole = 0, counted = 0;
    faces.forEach(function (f) {
      if (cosmeticRole[f.id]) return;
      counted++;
      if (holeWall[f.id] || holeFloor[f.id]) return;
      nonHole++;
    });

    // Stock faces: planar faces on the two extremes of the thinnest axis, facing outward.
    var stock = { lo: { ids: [], area: 0 }, hi: { ids: [], area: 0 } };
    faces.forEach(function (f) {
      if (!f.planar || Math.abs(f.avg[thin]) < 0.985) return;
      var lo = Infinity, hi = -Infinity;
      f.tris.forEach(function (t) { t.P.forEach(function (p) { if (p[thin] < lo) lo = p[thin]; if (p[thin] > hi) hi = p[thin]; }); });
      if (f.avg[thin] < 0 && Math.abs(lo - mn[thin]) <= tol && Math.abs(hi - mn[thin]) <= tol) { stock.lo.ids.push(f.id); stock.lo.area += f.area; }
      if (f.avg[thin] > 0 && Math.abs(hi - mx[thin]) <= tol && Math.abs(lo - mx[thin]) <= tol) { stock.hi.ids.push(f.id); stock.hi.area += f.area; }
    });
    var stockIds = {};
    stock.lo.ids.concat(stock.hi.ids).forEach(function (id) { stockIds[id] = true; });

    // Interior floors: planar faces perpendicular to the thickness that are not stock faces.
    var interior = 0;
    faces.forEach(function (f) {
      if (!f.planar || Math.abs(f.avg[thin]) < 0.985 || stockIds[f.id]) return;
      interior += f.area;
    });

    // Outside profile: longest boundary loop of the stock faces on each side; hole openings are shorter loops.
    var owners = new Map();
    faces.forEach(function (f) {
      f.edges.forEach(function (e, k) {
        if (e.count !== 1) return;
        if (!owners.has(k)) owners.set(k, []);
        owners.get(k).push(f.id);
      });
    });
    function outerLoop(ids) {
      var idSet = {};
      ids.forEach(function (id) { idSet[id] = true; });
      var parent = new Map();
      function find(x) { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; }
      var edges = [];
      ids.forEach(function (id) {
        faces[id].edges.forEach(function (e, k) {
          if (e.count !== 1) return;
          var o = owners.get(k) || [];
          var other = o.filter(function (x) { return x !== id; })[0];
          if (other !== undefined && idSet[other]) return;
          if (!parent.has(e.a)) parent.set(e.a, e.a);
          if (!parent.has(e.b)) parent.set(e.b, e.b);
          parent.set(find(e.a), find(e.b));
          edges.push(e);
        });
      });
      var loops = {};
      edges.forEach(function (e) { var r = find(e.a); loops[r] = (loops[r] || 0) + e.len; });
      var best = 0;
      Object.keys(loops).forEach(function (k) { if (loops[k] > best) best = loops[k]; });
      return best;
    }
    var profile = Math.max(stock.lo.ids.length ? outerLoop(stock.lo.ids) : 0, stock.hi.ids.length ? outerLoop(stock.hi.ids) : 0);
    var next = bbox[order[1]];
    return {
      nonHoleFaceCount: nonHole,
      countedFaceCount: counted,
      plate: {
        thicknessAxis: ['x', 'y', 'z'][thin],
        thicknessIn: round4(bbox[thin]),
        thicknessRatio: next > 0 ? round4(bbox[thin] / next) : null,
        stockFacesPlanar: stock.lo.ids.length > 0 && stock.hi.ids.length > 0,
        stockFaceAreaIn2: round4(stock.lo.area + stock.hi.area),
        interiorFloorAreaIn2: round4(interior),
        outerProfileLengthIn: round4(profile)
      }
    };
  }

  // ---------------------------------------------------------------- timing measurements
  // Geometry the private pricing service uses for machine-time estimates. Only
  // measurements are produced here; no rates, speeds, or prices.
  function extentAlong(face, dir) {
    var lo = Infinity, hi = -Infinity;
    face.tris.forEach(function (t) {
      t.P.forEach(function (p) {
        var a = vDot(p, dir);
        if (a < lo) lo = a;
        if (a > hi) hi = a;
      });
    });
    return hi - lo;
  }

  function round4(n) { return Math.round(n * 10000) / 10000; }

  function measureTimingFeatures(meshes) {
    var faces = buildFilterFaces(meshes);
    var model = buildSideMesh(meshes);
    var diag = Math.hypot(model.max[0] - model.min[0], model.max[1] - model.min[1], model.max[2] - model.min[2]) || 1;
    var eps = Math.max(2e-4, diag * 2e-4);
    var bbox = [0, 1, 2].map(function (k) { return model.max[k] - model.min[k]; });
    var axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

    // Internal cylindrical faces, including walls the exporter split into halves.
    var cyls = [];
    faces.forEach(function (f) {
      if (f.planar || f.spread < 25) return;
      var fit = cylinderFit(f);
      if (!fit || !fit.center || !fit.axis) return;
      if (!internalCylinder(f, fit)) return;
      var span = axialSpan(f, fit);
      if (!(span.depth > 1e-5) || !(fit.radius > 1e-4)) return;
      var ang = f.area / (fit.radius * span.depth) * 180 / Math.PI;
      cyls.push({ id: f.id, radius: fit.radius, axis: fit.axis, center: fit.center, lo: span.lo, hi: span.hi, ang: ang });
    });
    function axialRange(q, refAxis) {
      var s = vDot(q.axis, refAxis) >= 0 ? 1 : -1;
      return s > 0 ? [q.lo, q.hi] : [-q.hi, -q.lo];
    }
    function overlaps(g, b) {
      var br = axialRange(b, g[0].axis);
      var glo = Infinity, ghi = -Infinity;
      g.forEach(function (q) {
        var qr = axialRange(q, g[0].axis);
        if (qr[0] < glo) glo = qr[0];
        if (qr[1] > ghi) ghi = qr[1];
      });
      return !(br[1] < glo - 0.01 || br[0] > ghi + 0.01);
    }
    var groups = [];
    var used = {};
    cyls.forEach(function (a, i) {
      if (used[i]) return;
      used[i] = true;
      var g = [a];
      var grew = true;
      while (grew) {
        grew = false;
        cyls.forEach(function (b, j) {
          if (used[j]) return;
          if (Math.abs(a.radius - b.radius) > 0.002) return;
          if (Math.abs(vDot(a.axis, b.axis)) < 0.999) return;
          if (axisDistance(a, b) > 0.01) return;
          if (!overlaps(g, b)) return;
          used[j] = true;
          g.push(b);
          grew = true;
        });
      }
      groups.push(g);
    });

    var holes = [];
    var featureWidths = [];
    var cornerRadii = [];
    groups.forEach(function (g) {
      var ang = g.reduce(function (sum, q) { return sum + q.ang; }, 0);
      var diameter = g[0].radius * 2;
      var lo = Infinity, hi = -Infinity;
      g.forEach(function (q) {
        var qr = axialRange(q, g[0].axis);
        if (qr[0] < lo) lo = qr[0];
        if (qr[1] > hi) hi = qr[1];
      });
      if (ang >= 250) {
        holes.push({ diameter: diameter, axis: g[0].axis, center: g[0].center, lo: lo, hi: hi });
      } else if (ang >= 140) {
        // Half cylinder: rounded end of a slot. Its diameter is the slot width.
        featureWidths.push(diameter);
      } else if (ang >= 30) {
        // Quarter cylinder or arc: inside corner radius.
        cornerRadii.push(g[0].radius);
      }
    });
    // Merge coaxial pieces of the same hole diameter that meet end to end.
    var merged = [];
    holes.forEach(function (h) {
      var target = null;
      merged.forEach(function (m) {
        if (target) return;
        if (Math.abs(m.diameter - h.diameter) > 0.002) return;
        if (Math.abs(vDot(m.axis, h.axis)) < 0.999) return;
        if (axisDistance(m, h) > 0.01) return;
        var hr = axialRange(h, m.axis);
        if (hr[1] < m.lo - 0.005 || hr[0] > m.hi + 0.005) return;
        target = m;
        m.lo = Math.min(m.lo, hr[0]);
        m.hi = Math.max(m.hi, hr[1]);
      });
      if (!target) merged.push(h);
    });
    holes = merged;

    // Open past an end when a ray from the hole axis just beyond that end hits nothing.
    function openAlong(h, sign) {
      var end = sign > 0 ? h.hi : h.lo;
      var dir = [h.axis[0] * sign, h.axis[1] * sign, h.axis[2] * sign];
      var base = vDot(h.center, h.axis);
      var origin = [0, 1, 2].map(function (k) { return h.center[k] + h.axis[k] * (end - base) + dir[k] * eps * 2; });
      return rayHitAny(model, origin, dir, eps) === Infinity;
    }
    var holeList = holes.map(function (h) {
      return {
        diameterIn: round4(h.diameter),
        depthIn: round4(h.hi - h.lo),
        through: !!(openAlong(h, -1) && openAlong(h, 1)),
        axis: h.axis.map(function (x) { return Math.round(x * 1000) / 1000; })
      };
    }).filter(function (h) { return h.depthIn > 0.001; });

    // Pocket and slot floors: planar floor, at least two concave walls, open above.
    faces.forEach(function (f) {
      if (!f.planar || !f.avg || f.area < 0.002) return;
      var walls = f.adj.filter(function (j) {
        var edges = sharedBoundaryEdges(f, faces[j]);
        return edges.some(function (e) { return edgeConcave(f, faces[j], e); });
      });
      if (walls.length < 2) return;
      // Angled floors (chamfers, countersinks) are not pockets that limit the roughing tool.
      if (Math.max(Math.abs(f.avg[0]), Math.abs(f.avg[1]), Math.abs(f.avg[2])) < 0.985) return;
      var c = faceCentroid(f);
      if (!c) return;
      var start = [c.p[0] + f.avg[0] * 0.002, c.p[1] + f.avg[1] * 0.002, c.p[2] + f.avg[2] * 0.002];
      if (rayHitAny(model, start, f.avg, eps) !== Infinity) return;
      var width = planeMinWidth(f, f.avg);
      if (holeBottomDiameter(f, walls, faces, width)) return;
      if (width > 0.01) featureWidths.push(width);
    });
    cornerRadii.forEach(function (r) { if (r > 0.005) featureWidths.push(r * 2); });
    var minFeature = featureWidths.length ? Math.min.apply(null, featureWidths) : null;

    // Walls and floors. Planar faces normal to the thinnest bounding-box axis are
    // floors; other planar faces are walls (small angled edge breaks excluded).
    // Curved faces whose normals stay perpendicular to one axis are walls.
    var thin = 0;
    for (var t2 = 1; t2 < 3; t2++) if (bbox[t2] < bbox[thin]) thin = t2;
    var floorArea = 0, wallArea = 0, wallHeight = 0;
    faces.forEach(function (f) {
      if (!(f.area > 1e-6)) return;
      if (f.planar) {
        var n = f.avg;
        if (Math.abs(n[thin]) > 0.985) { floorArea += f.area; return; }
        var axisAligned = Math.max(Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2])) > 0.985;
        if (!axisAligned && f.stripWidth <= 0.03) return;
        wallArea += f.area;
        var hgt;
        if (Math.abs(n[thin]) < 0.1) {
          hgt = extentAlong(f, axes[thin]);
        } else {
          hgt = Math.min(extentAlong(f, axes[(thin + 1) % 3]), extentAlong(f, axes[(thin + 2) % 3]));
        }
        if (hgt > wallHeight) wallHeight = hgt;
        return;
      }
      var wallAxis = -1;
      for (var b = 0; b < 3 && wallAxis < 0; b++) {
        var ok = f.tris.every(function (t) { return !t.n || Math.abs(t.n[b]) <= 0.05; });
        if (ok) wallAxis = b;
      }
      // Only cylindrical walls; freeform surfaces are finished by surfacing passes.
      var wallFit = wallAxis >= 0 ? cylinderFit(f) : null;
      // Only cylindrical walls; freeform surfaces are finished by surfacing passes.
      // A very large radius (gently curved surface) is surfacing, not a wall.
      if (wallAxis >= 0 && (!wallFit || wallFit.radius > 1.0)) wallAxis = -1;
      if (wallAxis >= 0) {
        wallArea += f.area;
        var h2 = extentAlong(f, axes[wallAxis]);
        if (h2 > wallHeight) wallHeight = h2;
      }
    });

    // Edge length for chamfer/deburr: convex edges between faces that meet at an angle.
    var owners = new Map();
    faces.forEach(function (f) {
      f.edges.forEach(function (e, k) {
        if (e.count !== 1) return;
        if (!owners.has(k)) owners.set(k, []);
        owners.get(k).push(f.id);
      });
    });
    var edgeLength = 0;
    owners.forEach(function (ids) {
      if (ids.length !== 2) return;
      var a = faces[ids[0]], b = faces[ids[1]];
      var e = a.edges.get(Array.from(a.edges.keys()).find(function (k) { return b.edges.has(k) && a.edges.get(k).count === 1 && b.edges.get(k).count === 1; }));
      if (!e) return;
      var ta = triangleOnEdge(a, e), tb = triangleOnEdge(b, e);
      if (!ta || !tb) return;
      if (vDot(ta.n, tb.n) > 0.999) return;
      var pa = otherPoint(ta, e), pb = otherPoint(tb, e);
      if (!pa || !pb) return;
      var concave = vDot(ta.n, vSub(pb, pa)) > 1e-6 || vDot(tb.n, vSub(pa, pb)) > 1e-6;
      if (concave) return;
      edgeLength += e.len;
    });

    return {
      holes: holeList,
      holeCount: holeList.length,
      minFeatureWidthIn: minFeature == null ? null : round4(minFeature),
      minInsideCornerRadiusIn: cornerRadii.length ? round4(Math.min.apply(null, cornerRadii)) : null,
      wallAreaIn2: round4(wallArea),
      wallHeightIn: round4(wallHeight),
      floorAreaIn2: round4(floorArea),
      edgeLengthIn: round4(edgeLength)
    };
  }

  function detectDeepFeatures(meshes, cfg) {
    var faces = buildFilterFaces(meshes);
    var model = buildSideMesh(meshes);
    var diag = Math.hypot(model.max[0] - model.min[0], model.max[1] - model.min[1], model.max[2] - model.min[2]) || 1;
    var eps = Math.max(2e-4, diag * 2e-4);
    var cyls = [];
    faces.forEach(function (f) {
      if (f.planar || f.spread < 140) return;
      var fit = cylinderFit(f);
      if (!fit || !fit.center || !fit.axis) return;
      if (!internalCylinder(f, fit)) return;
      var span = axialSpan(f, fit);
      cyls.push({ id: f.id, radius: fit.radius, axis: fit.axis, center: fit.center, lo: span.lo, hi: span.hi, depth: span.depth });
    });
    var used = {};
    var holes = [];
    cyls.forEach(function (a, i) {
      if (used[i]) return;
      var group = [a];
      used[i] = true;
      cyls.forEach(function (b, j) {
        if (used[j]) return;
        if (Math.abs(a.radius - b.radius) > 0.002) return;
        if (Math.abs(vDot(a.axis, b.axis)) < 0.999) return;
        if (axisDistance(a, b) > 0.01) return;
        used[j] = true;
        group.push(b);
      });
      var lo = Math.min.apply(null, group.map(function (g) { return g.lo; }));
      var hi = Math.max.apply(null, group.map(function (g) { return g.hi; }));
      holes.push({ ids: group.map(function (g) { return g.id; }), radius: a.radius, axis: a.axis, center: a.center, depth: hi - lo });
    });

    var flags = [];
    holes.forEach(function (h) {
      var diameter = h.radius * 2;
      if (!(diameter > 1e-4)) return;
      var counterbore = holes.some(function (o) {
        if (o === h) return false;
        if (o.radius >= h.radius - 0.002) return false;
        if (Math.abs(vDot(o.axis, h.axis)) < 0.999) return false;
        return axisDistance(h, o) <= 0.02;
      });
      var ratio = h.depth / diameter;
      if (counterbore) {
        if (ratio > cfg.pocketMaxDepthToWidth) flags.push({ kind: 'counterbore', faces: h.ids, diameter: diameter, depth: h.depth, ratio: ratio });
      } else if (ratio > cfg.holeMaxDepthToDiameter) {
        flags.push({ kind: 'hole', faces: h.ids, diameter: diameter, depth: h.depth, ratio: ratio });
      }
    });

    faces.forEach(function (f) {
      if (!f.planar || !f.avg || f.area < 0.002) return;
      var walls = f.adj.filter(function (j) {
        var edges = sharedBoundaryEdges(f, faces[j]);
        return edges.some(function (e) { return edgeConcave(f, faces[j], e); });
      });
      if (walls.length < 2) return;
      var c = faceCentroid(f);
      if (!c) return;
      var start = [c.p[0] + f.avg[0] * 0.002, c.p[1] + f.avg[1] * 0.002, c.p[2] + f.avg[2] * 0.002];
      if (rayHitAny(model, start, f.avg, eps) !== Infinity) return;
      var depth = Infinity;
      walls.forEach(function (j) {
        var d = extentAlongNormal(faces[j], f.avg);
        if (d < depth) depth = d;
      });
      var width = planeMinWidth(f, f.avg);
      if (!(width > 1e-4) || !(depth < Infinity)) return;
      var ratio = depth / width;
      // A flat-bottomed drilled hole whose cylindrical wall the exporter split into
      // two or more faces looks like a pocket floor with two concave walls. Judge it
      // by the hole rule (depth / diameter) instead of the pocket rule.
      var holeBottom = holeBottomDiameter(f, walls, faces, width);
      if (holeBottom) {
        var holeRatio = depth / holeBottom;
        if (holeRatio > cfg.holeMaxDepthToDiameter) flags.push({ kind: 'hole', faces: [f.id], diameter: holeBottom, depth: depth, ratio: holeRatio });
        return;
      }
      if (ratio > cfg.pocketMaxDepthToWidth) flags.push({ kind: 'pocket', faces: [f.id], width: width, depth: depth, ratio: ratio });
    });
    return { review: flags.length > 0, flags: flags };
  }

  function detectMachinedSides(meshes) {
    var started = Date.now();
    var cfg = sideSettings();
    var model = buildSideMesh(meshes);
    var diag = Math.hypot(model.max[0] - model.min[0], model.max[1] - model.min[1], model.max[2] - model.min[2]) || 1;
    var eps = Math.max(2e-4, diag * 2e-4);
    var uncertainReasons = [];
    if (model.missingFaces || !model.faces.length) uncertainReasons.push('low_quality_mesh');

    var features = [];
    var ignoredArea = 0;
    var stockArea = 0;
    var totalArea = 0;
    var debugFaces = [];
    var planarArea = 0;
    var offAxisPlanarArea = 0;

    model.faces.forEach(function (face, fi) {
      totalArea += face.area;
      if (!face.tris.length || face.area < 1e-10) return;
      var g = faceGeometry(model, face, cfg);
      if (g.planar) {
        planarArea += face.area;
        if (g.axis < 0) offAxisPlanarArea += face.area;
      }
      var stock = stockSide(model, g, cfg);
      if (stock >= 0) {
        stockArea += face.area;
        debugFaces.push({ face: fi, role: 'stock', side: SIDE_NAMES[stock] });
        return;
      }
      var angledPlanar = g.planar && g.axis < 0;
      var curved = !g.planar;
      if ((angledPlanar || curved) && g.width <= cfg.edgeBreakMaxWidthIn) {
        ignoredArea += face.area;
        debugFaces.push({ face: fi, role: 'edge_break', width: Number(g.width.toFixed(4)) });
        return;
      }
      // A small-radius round sitting on a stock edge: narrow curved strip touching the bbox.
      if (curved && g.width <= cfg.edgeBreakMaxWidthIn * 1.5 && touchesStockEdge(model, g, cfg) >= 2 && g.width <= cfg.edgeBreakMaxWidthIn) {
        ignoredArea += face.area;
        return;
      }

      var faceMin = g.min, faceMax = g.max;
      var samples = faceSamples(model, face, cfg.maxSamplesPerFace);
      var clearCount = [0, 0, 0, 0, 0, 0];
      var used = 0;
      samples.forEach(function (s) {
        var o = [s.p[0] + s.n[0] * eps, s.p[1] + s.n[1] * eps, s.p[2] + s.n[2] * eps];
        used++;
        for (var d = 0; d < 6; d++) {
          var dir = SIDE_DIRS[d];
          // A direction pointing into the surface cannot machine it.
          var facing = dir[0] * s.n[0] + dir[1] * s.n[1] + dir[2] * s.n[2];
          if (facing < -0.05) continue;
          if (rayHit(model, o, dir, eps * 0.5) !== Infinity) continue;
          // Sideways access only counts within the tool reach from the stock boundary on that side.
          // A face that faces the direction (normal . d > 0.1) counts however deep it is.
          // The whole face must be within reach: measure to its farthest point from that side.
          var axis = d >> 1;
          var depth = (d % 2 === 0) ? model.max[axis] - faceMin[axis] : faceMax[axis] - model.min[axis];
          if (depth <= cfg.maxReachIn + cfg.stockTolIn || facing > 0.1) clearCount[d]++;
        }
      });
      var reach = [];
      var bestShare = 0;
      for (var d2 = 0; d2 < 6; d2++) {
        if (!used) break;
        var share = clearCount[d2] / used;
        if (share >= 0.5) reach.push(d2);
        if (share > bestShare) bestShare = share;
      }
      // Inconclusive when samples disagree and no side clearly reaches the feature,
      // and the samples are not clearly blocked from every side (a clear undercut).
      // Inconclusive only when no side clearly reaches the feature (best share under 0.5).
      // A feature that one or more sides do reach is assigned, even if some samples are blocked.
      var mixed = !used || (bestShare > 0.15 && bestShare < 0.5);
      features.push({ face: fi, area: face.area, reach: reach, mixed: mixed, g: g });
      debugFaces.push({ face: fi, role: 'feature', reach: reach.map(function (x) { return SIDE_NAMES[x]; }), mixed: mixed, width: Number(g.width.toFixed(4)) });
    });

    var sharp = { review: false, note: false, faces: [] };
    try { sharp = detectSharpCorners(meshes, features, debugFaces, cfg); } catch (err) { sharp = { review: false, note: false, faces: [] }; }
    var deep = { review: false, flags: [] };
    try { deep = detectDeepFeatures(meshes, cfg); } catch (err) { deep = { review: false, flags: [] }; }

    var angled = { groups: 0, faces: {}, holes: 0, curvedReview: false, deepReview: false };
    try { angled = detectAngledHoles(meshes); } catch (err) { angled = { groups: 0, faces: {}, holes: 0, curvedReview: false, deepReview: false }; }

    var undercut = false;
    var coverable = [];
    var unassignedArea = 0;
    features.forEach(function (f) {
      if (angled.faces[f.face]) return;
      if (!f.reach.length) {
        if (f.mixed) unassignedArea += f.area;
        else undercut = true;
        return;
      }
      if (f.mixed) uncertainReasons.push('inconclusive_samples');
      coverable.push(f);
    });
    var featureArea = features.reduce(function (s, f) { return s + f.area; }, 0);
    if (featureArea > 0 && unassignedArea / featureArea > cfg.unassignedShareMax) uncertainReasons.push('unassigned_area');
    if (unassignedArea > 0 && uncertainReasons.indexOf('inconclusive_samples') === -1) uncertainReasons.push('inconclusive_samples');

    // Minimum set cover over 6 sides (64 subsets).
    var best = null;
    for (var mask = 0; mask < 64; mask++) {
      var ok = true;
      for (var c = 0; c < coverable.length && ok; c++) {
        var hit = false;
        for (var r = 0; r < coverable[c].reach.length; r++) {
          if (mask & (1 << coverable[c].reach[r])) { hit = true; break; }
        }
        if (!hit) ok = false;
      }
      if (!ok) continue;
      var bits = 0;
      for (var b = 0; b < 6; b++) if (mask & (1 << b)) bits++;
      if (best === null || bits < best.bits) best = { bits: bits, mask: mask };
    }
    var detected = Math.max(1, best ? best.bits : 1);
    // Features whose samples were inconclusive and unreachable are treated as needing a side.
    if (unassignedArea > 0) detected = Math.min(6, detected + 0);

    var offAxisShare = planarArea > 0 ? offAxisPlanarArea / planarArea : 0;
    if (offAxisShare > cfg.offAxisShareMax) uncertainReasons.push('off_axis_faces');

    var elapsed = Date.now() - started;
    // Running past the time budget does not change the result, so it is reported
    // in debug only and does not add the uncertainty setup.
    var overBudget = elapsed > cfg.budgetMs;
    var uncertain = uncertainReasons.length > 0;
    var sideCount = uncertain ? Math.min(6, detected + 1) : detected;
    sideCount += angled.groups;
    var sides = [];
    if (best) for (var s2 = 0; s2 < 6; s2++) if (best.mask & (1 << s2)) sides.push(SIDE_NAMES[s2]);

    return {
      machinedSideCount: sideCount,
      detectedSideCount: detected,
      setupsOver4: detected > 4 || sideCount > 4,
      hasUndercut: undercut || sharp.review || !!angled.curvedReview || !!angled.deepReview || !!deep.review,
      sharpInternalCorner: !!sharp.review,
      sharpInsideCorners: !!sharp.note,
      curvedSurfaceHoles: !!angled.curvedReview,
      deepAngledHoles: !!angled.deepReview || !!deep.review,
      deepFeatures: deep.flags,
      detectionUncertain: uncertain,
      angledHoleGroups: angled.groups,
      debug: {
        sides: sides,
        features: features.length,
        uncertainReasons: uncertainReasons.filter(function (x, i, arr) { return arr.indexOf(x) === i; }),
        elapsedMs: elapsed,
        overTimeBudget: overBudget,
        offAxisPlanarShare: Number(offAxisShare.toFixed(3)),
        triangles: model.tris.length,
        faces: debugFaces
      }
    };
  }

  // ---------------------------------------------------------------- solid bodies
  // Groups occt-import-js meshes into solid bodies and drops surface, sheet, and
  // reference geometry (open shells) before counting parts. Each occt mesh is
  // one body or one piece of a body; open pieces that share boundary edges are
  // joined back into the solid they came from.

  var DEGENERATE_EDGE_IN = 1e-6;

  // Values that round to zero must share one key. A tiny negative coordinate
  // otherwise becomes "-0.00000" and splits a vertex from "0.00000".
  function weldCoord(v) {
    if (Math.abs(v) < 5e-6) return '0.00000';
    return v.toFixed(5);
  }

  function meshTopology(mesh) {
    var pos = mesh.attributes.position.array;
    var idx = mesh.index.array;
    var ids = new Int32Array(pos.length / 3);
    var weld = new Map();
    var keys = [];
    var pts = [];
    for (var i = 0; i < pos.length / 3; i++) {
      var key = weldCoord(pos[i * 3]) + ',' + weldCoord(pos[i * 3 + 1]) + ',' + weldCoord(pos[i * 3 + 2]);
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

  // Joel, Dec 28 2026: flat-stock round parts at or under 1:10 thickness-to-diameter are milled.
  var FLAT_ROUND_MAX_LD = 0.10;

  function roundPartCheck(measurements) {
    var bbox = measurements.bboxIn;
    var axes = [
      { axis: 0, u: 1, v: 2, pair: Math.abs(bbox[1] - bbox[2]) / Math.max(bbox[1], bbox[2], 1e-9) },
      { axis: 1, u: 0, v: 2, pair: Math.abs(bbox[0] - bbox[2]) / Math.max(bbox[0], bbox[2], 1e-9) },
      { axis: 2, u: 0, v: 1, pair: Math.abs(bbox[0] - bbox[1]) / Math.max(bbox[0], bbox[1], 1e-9) }
    ];
    axes.sort(function (a, b) { return a.pair - b.pair; });
    var candidate = axes[0];
    // Thickness-to-diameter along the candidate axis. For a disc this is the
    // plate thickness over its diameter; for a shaft or bushing it is the
    // turned length over its diameter. Debug/test value only, never shown.
    var lengthIn = bbox[candidate.axis];
    var diameterIn = (bbox[candidate.u] + bbox[candidate.v]) / 2;
    var aspectRatio = diameterIn > 0 ? lengthIn / diameterIn : 99;

    if (candidate.pair > 0.08) {
      return {
        isRound: false,
        suggestedProcess: 'mill',
        aspectRatio: aspectRatio,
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
    var circular = ratio <= 1.12;
    // Flat circular parts cut from flat stock (plates, discs, rings) with
    // L/D <= 0.10 are milled and keep the instant estimate, unless the part
    // carries a lathe-only tell: a conical/revolved freeform surface
    // (has_3d_surfacing) or an undercut.
    var sides = measurements.sides;
    var latheTell = !!measurements.has_3d_surfacing || !!(sides && sides.hasUndercut);
    var flatStockRound = circular && aspectRatio <= FLAT_ROUND_MAX_LD && !latheTell;
    var isRound = circular && !flatStockRound;
    return {
      isRound: isRound,
      suggestedProcess: 'mill',
      radiusRatio: ratio,
      aspectRatio: aspectRatio,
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
    detectMachinedSides: detectMachinedSides,
    findSolidBodies: findSolidBodies,
    classifyCosmeticFaces: classifyCosmeticFaces,
    roundPartCheck: roundPartCheck,
    formatIn: formatIn
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.GCPCad = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
