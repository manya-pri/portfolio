/* Portfolio scripts: the Three.js hand scene plus small UI helpers.
   The hand uses MediaPipe's 21-landmark topology (wrist, then four joints per finger). */
(function () {
  "use strict";

  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  initUI();
  try {
    initScene();
  } catch (err) {
    document.documentElement.classList.add("no-webgl");
  }

  /* ---------- UI helpers ---------- */
  function initUI() {
    // 3D tilt on cards that carry data-tilt.
    document.querySelectorAll("[data-tilt]").forEach(function (el) {
      el.addEventListener("pointermove", function (e) {
        if (reduce || e.pointerType === "touch") return;
        var r = el.getBoundingClientRect();
        var px = (e.clientX - r.left) / r.width - 0.5;
        var py = (e.clientY - r.top) / r.height - 0.5;
        el.style.setProperty("--rx", (-py * 8).toFixed(2) + "deg");
        el.style.setProperty("--ry", (px * 10).toFixed(2) + "deg");
        el.style.setProperty("--gx", ((px + 0.5) * 100).toFixed(1) + "%");
        el.style.setProperty("--gy", ((py + 0.5) * 100).toFixed(1) + "%");
      });
      el.addEventListener("pointerleave", function () {
        el.style.setProperty("--rx", "0deg");
        el.style.setProperty("--ry", "0deg");
      });
    });

    // Copy email, with a select-the-text fallback when the clipboard is blocked.
    var btn = document.getElementById("copy-email");
    var status = document.getElementById("copy-status");
    var address = document.getElementById("email-text");
    if (btn && status && address) {
      btn.addEventListener("click", function () {
        var text = btn.getAttribute("data-copy") || address.textContent;
        var done = function (msg) {
          status.textContent = msg;
          setTimeout(function () { status.textContent = ""; }, 2500);
        };
        var fallback = function () {
          var range = document.createRange();
          range.selectNodeContents(address);
          var sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          done("Selected. Press Ctrl/Cmd + C");
        };
        try {
          navigator.clipboard.writeText(text).then(function () { done("Copied"); }, fallback);
        } catch (e) {
          fallback();
        }
      });
    }
  }

  /* ---------- Three.js scene ---------- */
  function initScene() {
    var canvas = document.getElementById("scene");
    if (!canvas || !window.THREE) throw new Error("Three.js unavailable");

    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
    renderer.setClearColor(0x000000, 0);

    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(45, 1, 0.1, 120);
    camera.position.set(0, 0, 15);

    var ICE = 0x8fb8ff;
    var CORAL = 0xff7a59;

    function dotTexture() {
      var c = document.createElement("canvas");
      c.width = c.height = 64;
      var g = c.getContext("2d");
      var grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, "rgba(255,255,255,1)");
      grad.addColorStop(0.35, "rgba(255,255,255,0.95)");
      grad.addColorStop(0.5, "rgba(255,255,255,0.25)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
      return new THREE.CanvasTexture(c);
    }
    var sprite = dotTexture();

    /* --- Hand rest pose (open palm), centred and scaled --- */
    var S = 0.62;
    var RAW = [
      [0, 0, 0],
      [-1.8, 1.2, 0.2], [-3.0, 2.8, 0.4], [-3.9, 4.2, 0.5], [-4.6, 5.5, 0.6],
      [-1.5, 4.6, 0], [-1.8, 7.3, 0.1], [-1.9, 9.0, 0.1], [-2.0, 10.4, 0.1],
      [0, 4.9, 0], [0, 7.9, 0.1], [0, 9.8, 0.1], [0, 11.3, 0.1],
      [1.5, 4.5, 0], [1.7, 7.2, 0.1], [1.8, 8.9, 0.1], [1.9, 10.2, 0.1],
      [2.8, 3.7, 0], [3.4, 5.9, 0.1], [3.8, 7.2, 0.1], [4.1, 8.4, 0.1]
    ];
    var REST = RAW.map(function (p) {
      return new THREE.Vector3(p[0] * S, (p[1] - 5.5) * S, p[2] * S);
    });

    var FINGERS = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
    var TIPS = [4, 8, 12, 16, 20];
    var BONES = [
      [0, 1], [1, 2], [2, 3], [3, 4],
      [0, 5], [5, 6], [6, 7], [7, 8],
      [5, 9], [9, 10], [10, 11], [11, 12],
      [9, 13], [13, 14], [14, 15], [15, 16],
      [13, 17], [17, 18], [18, 19], [19, 20],
      [0, 17]
    ];
    var WEB = [[4, 8], [8, 12], [12, 16], [16, 20], [1, 5], [2, 5], [0, 9], [0, 13]];
    var STEP = [0.8, 1.0, 0.7];

    var joints = new Float32Array(21 * 3);
    var tips = new Float32Array(TIPS.length * 3);
    var boneArr = new Float32Array(BONES.length * 6);
    var webArr = new Float32Array(WEB.length * 6);
    var cur = new THREE.Vector3();
    var seg = new THREE.Vector3();

    function setJoint(i, v) {
      joints[i * 3] = v.x;
      joints[i * 3 + 1] = v.y;
      joints[i * 3 + 2] = v.z;
    }

    function pose(t) {
      setJoint(0, REST[0]);
      FINGERS.forEach(function (f, fi) {
        var wave = reduce ? 0.12 : 0.5 + 0.5 * Math.sin(t * 1.15 - fi * 0.65);
        var curl = Math.pow(wave, 2.2) * (fi === 0 ? 0.35 : 0.62);
        cur.copy(REST[f[0]]);
        setJoint(f[0], cur);
        var acc = 0;
        for (var j = 1; j < 4; j++) {
          seg.copy(REST[f[j]]).sub(REST[f[j - 1]]);
          acc += curl * STEP[j - 1];
          var c = Math.cos(acc);
          var s = Math.sin(acc);
          cur.x += seg.x;
          cur.y += seg.y * c - seg.z * s;
          cur.z += seg.y * s + seg.z * c;
          setJoint(f[j], cur);
        }
      });
    }

    function fillPairs(arr, pairs) {
      for (var k = 0; k < pairs.length; k++) {
        var a = pairs[k][0] * 3;
        var b = pairs[k][1] * 3;
        arr[k * 6] = joints[a]; arr[k * 6 + 1] = joints[a + 1]; arr[k * 6 + 2] = joints[a + 2];
        arr[k * 6 + 3] = joints[b]; arr[k * 6 + 4] = joints[b + 1]; arr[k * 6 + 5] = joints[b + 2];
      }
    }

    function geo(arr) {
      var g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(arr, 3));
      return g;
    }

    var boneGeo = geo(boneArr);
    var webGeo = geo(webArr);
    var jointGeo = geo(joints);
    var tipGeo = geo(tips);

    var hand = new THREE.Group();
    hand.add(new THREE.LineSegments(webGeo, new THREE.LineBasicMaterial({ color: ICE, transparent: true, opacity: 0.28 })));
    hand.add(new THREE.LineSegments(boneGeo, new THREE.LineBasicMaterial({ color: ICE, transparent: true, opacity: 0.9 })));
    hand.add(new THREE.Points(jointGeo, new THREE.PointsMaterial({ color: ICE, size: 0.3, map: sprite, transparent: true, depthWrite: false })));
    hand.add(new THREE.Points(tipGeo, new THREE.PointsMaterial({ color: CORAL, size: 0.52, map: sprite, transparent: true, depthWrite: false })));
    scene.add(hand);

    /* --- Particle field --- */
    var N = 1400;
    var pArr = new Float32Array(N * 3);
    for (var i = 0; i < N; i++) {
      var r = 16 + Math.random() * 26;
      var th = Math.random() * Math.PI * 2;
      var ph = Math.acos(2 * Math.random() - 1);
      pArr[i * 3] = r * Math.sin(ph) * Math.cos(th);
      pArr[i * 3 + 1] = r * Math.sin(ph) * Math.sin(th);
      pArr[i * 3 + 2] = r * Math.cos(ph);
    }
    var field = new THREE.Points(geo(pArr), new THREE.PointsMaterial({
      color: 0x9fb6d8, size: 0.12, map: sprite, transparent: true, opacity: 0.55,
      depthWrite: false, blending: THREE.AdditiveBlending
    }));
    scene.add(field);

    /* --- State, input, resize --- */
    var st = { x: 3.4, ry: 0, rx: 0, mx: 0, my: 0, tmx: 0, tmy: 0, sc: 1 };

    window.addEventListener("pointermove", function (e) {
      st.tmx = (e.clientX / window.innerWidth - 0.5) * 2;
      st.tmy = -(e.clientY / window.innerHeight - 0.5) * 2;
    }, { passive: true });

    function resize() {
      var w = window.innerWidth;
      var h = window.innerHeight;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    window.addEventListener("resize", resize);
    resize();

    function scrollProgress() {
      var max = document.documentElement.scrollHeight - window.innerHeight;
      return max > 0 ? Math.min(Math.max(window.scrollY / max, 0), 1) : 0;
    }

    /* --- Render loop --- */
    var hud = document.getElementById("hud-fps");
    var lastTick = performance.now();
    var frames = 0;

    function frame(now) {
      requestAnimationFrame(frame);
      var t = now / 1000;

      frames++;
      if (now - lastTick >= 500) {
        if (hud) hud.textContent = Math.round((frames * 1000) / (now - lastTick));
        frames = 0;
        lastTick = now;
      }

      pose(t);
      fillPairs(boneArr, BONES);
      fillPairs(webArr, WEB);
      for (var k = 0; k < TIPS.length; k++) {
        tips[k * 3] = joints[TIPS[k] * 3];
        tips[k * 3 + 1] = joints[TIPS[k] * 3 + 1];
        tips[k * 3 + 2] = joints[TIPS[k] * 3 + 2];
      }
      boneGeo.attributes.position.needsUpdate = true;
      webGeo.attributes.position.needsUpdate = true;
      jointGeo.attributes.position.needsUpdate = true;
      tipGeo.attributes.position.needsUpdate = true;

      var p = scrollProgress();
      var wide = window.innerWidth >= 900;
      var targetX = wide ? 3.4 * Math.cos(p * Math.PI * 2.5) : 0;
      var targetScale = wide ? 1 : 0.75;
      var sway = reduce ? 0 : Math.sin(t * 0.35) * 0.2;

      st.mx += (st.tmx - st.mx) * 0.06;
      st.my += (st.tmy - st.my) * 0.06;
      st.x += (targetX - st.x) * 0.06;
      st.sc += (targetScale - st.sc) * 0.08;
      st.ry += (p * Math.PI * 2 + st.mx * 0.45 + sway - st.ry) * 0.07;
      st.rx += (-0.08 + st.my * 0.25 + p * 0.4 - st.rx) * 0.07;

      hand.position.x = st.x;
      hand.rotation.y = st.ry;
      hand.rotation.x = st.rx;
      hand.scale.setScalar(st.sc);

      field.rotation.y = (reduce ? 0 : t * 0.02) + p * 1.2;
      field.rotation.x = p * 0.3;
      camera.position.z = 15 - p * 1.5;

      renderer.render(scene, camera);
    }
    requestAnimationFrame(frame);
  }
})();
