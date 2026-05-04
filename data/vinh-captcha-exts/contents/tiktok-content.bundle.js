// let hostUrl = "http://localhost:33556";
// let hostUrl = "https://captcha.bohubo.com";
let hostUrl = "https://captcha.ntvcloud.com/";

// Hàm trả về host cố định
async function getHostUrl() {
  return hostUrl;
}
async function rotateApiCall(outerB64, innerB64) {
  try {
    const hosturl = await getHostUrl();

    const rotateUrl = hosturl + "/tiktok/rotate";

    const resp = await fetch(rotateUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        Base64anhTrong: innerB64,
        Bade64anhNgoai: outerB64,
        outputimage: false,
      }),
    });

    if (!resp.ok) throw new Error("Lỗi khi gọi rotate API: " + resp.status);

    const data = await resp.json();

    if (!data.success) {
      throw new Error("API trả về lỗi: " + JSON.stringify(data));
    }

    const angle = data.angle;

    console.log("angle =", angle);
    return {
      rotate: angle / 360,
    };
  } catch (err) {
    console.error("rotateApiCall error:", err);
    return null;
  }
}
async function puzzleApiCall(puzzleB64) {
  try {
    // Lấy host từ GitHub
    const hosturl = await getHostUrl();

    const puzzleUrl = hosturl + "/tiktok/puzzle";

    // Gửi ảnh đến server
    const resp = await fetch(puzzleUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        base64_image: puzzleB64,
        outputimage: false,
      }),
    });

    if (!resp.ok) throw new Error("Lỗi khi gọi puzzle API: " + resp.status);
    const data = await resp.json();

    if (!data.success) {
      throw new Error("API trả về lỗi: " + JSON.stringify(data));
    }

    const slideXProportion = data.proportion;
    console.log("slideXProportion = " + slideXProportion);
    return slideXProportion;
  } catch (err) {
    console.error("puzzleApiCall error:", err);
    return null;
  }
}
async function shapesApiCall(imageB64) {
  try {
    const hosturl = await getHostUrl();

    const sharpurl = hosturl + "/tiktok/twoobject";

    const resp = await fetch(sharpurl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        base64_image: imageB64,

        outputimage: false,
      }),
    });

    if (!resp.ok) throw new Error("Lỗi từ API: " + resp.status);
    const data = await resp.json();

    if (
      !data.success ||
      !data.result ||
      !data.result.diem1 ||
      !data.result.diem2
    ) {
      throw new Error("Dữ liệu trả về không hợp lệ: " + JSON.stringify(data));
    }

    const [x1, y1, proportion1] = data.result.diem1;
    const [x2, y2, proportion2] = data.result.diem2;

    // Giả sử proportion1 và proportion2 là mảng 2 phần tử, ta destructure tiếp:
    const [proportionx1, proportiony1] = proportion1;
    const [proportionx2, proportiony2] = proportion2;
    return {
      pointA: {
        abs: { x: x1, y: y1 },
        prop: { x: proportionx1, y: proportiony1 },
      },
      pointB: {
        abs: { x: x2, y: y2 },
        prop: { x: proportionx2, y: proportiony2 },
      },
    };
  } catch (err) {
    console.error("shapesApiCall error:", err);
    return null;
  }
}
var Wrappers = {
  V1: ".captcha-disable-scroll",
  V2: ".captcha-verify-container",
};
var RotateV1 = {
  INNER: "[data-testid=whirl-inner-img]",
  OUTER: "[data-testid=whirl-outer-img]",
  SLIDE_BAR: ".captcha_verify_slide--slidebar",
  SLIDER_DRAG_BUTTON: ".secsdk-captcha-drag-icon",
  UNIQUE_IDENTIFIER: ".captcha-disable-scroll [data-testid=whirl-inner-img]",
};
var RotateV2 = {
  INNER: ".captcha-verify-container > div > div > div > img.cap-absolute",
  OUTER: ".captcha-verify-container > div > div > div > img:first-child",
  SLIDE_BAR:
    ".captcha-verify-container > div > div > div.cap-w-full > div.cap-rounded-full",
  SLIDER_DRAG_BUTTON: "div[draggable=true]:has(.secsdk-captcha-drag-icon)",
  UNIQUE_IDENTIFIER:
    ".captcha-verify-container > div > div > div > img.cap-absolute",
};
var PuzzleV1 = {
  PIECE: "img.captcha_verify_img_slide",
  PUZZLE: "#captcha-verify-image",
  SLIDER_DRAG_BUTTON: ".secsdk-captcha-drag-icon",
  UNIQUE_IDENTIFIER: ".captcha-disable-scroll img.captcha_verify_img_slide",
};
var PuzzleV2 = {
  PIECE: ".captcha-verify-container .cap-absolute img",
  PUZZLE: "#captcha-verify-image",
  SLIDER_DRAG_BUTTON: "div[draggable=true]:has(.secsdk-captcha-drag-icon)",
  PIECE_IMAGE_CONTAINER:
    ".captcha-verify-container div[draggable=true]:has(img[draggable=false])",
  UNIQUE_IDENTIFIER: ".captcha-verify-container #captcha-verify-image",
};
var ShapesV1 = {
  IMAGE: "#captcha-verify-image",
  SUBMIT_BUTTON: ".verify-captcha-submit-button",
  UNIQUE_IDENTIFIER: ".captcha-disable-scroll .verify-captcha-submit-button",
};
var ShapesV2 = {
  IMAGE: ".captcha-verify-container div.cap-relative img",
  SUBMIT_BUTTON: ".captcha-verify-container .cap-relative button.cap-w-full",
  UNIQUE_IDENTIFIER:
    ".captcha-verify-container .cap-relative button.cap-w-full",
};

(() => {
  "use strict";

  const e = {
    API_KEY: {
      key: "api_key",
      defaultValue: "",
    },
    POWER_ON: {
      key: "power_on",
      defaultValue: true,
    },
    TIKTOK: {
      key: "tiktok",
      defaultValue: {
        delayClick: 500,
        delaySwipe: 15,
        loop: true,
        isActive: true,
      },
    },
    FUNCAPTCHA: {
      key: "funcaptcha",
      defaultValue: {
        delayClick: 100,
        loop: true,
        isActive: true,
        maxImageCaptcha: 25,
      },
    },
    ZALO: {
      key: "zalo",
      defaultValue: {
        delayClick: 100,
        loop: true,
        isActive: true,
      },
    },
    SHOPEE: {
      key: "shopee",
      defaultValue: {
        delaySwipe: 15,
        loop: true,
        isActive: true,
      },
    },
    RECAPTCHAV2: {
      key: "reCaptchav2",
      defaultValue: {
        delayClick: 500,
        loop: true,
        isActive: true,
        useToken: false,
      },
    },
    AMZN: {
      key: "amzn",
      defaultValue: {
        delayClick: 100,
        loop: true,
        isActive: true,
      },
    },
    GEETEST: {
      key: "geetest",
      defaultValue: {
        delayClick: 500,
        delaySwipe: 15,
        loop: true,
        isActive: true,
      },
    },
    GARENA: {
      key: "garena",
      defaultValue: {
        delayClick: 500,
        delaySwipe: 15,
        loop: true,
        isActive: true,
      },
    },
  };
  async function t(e, t, a) {
    const n = "undefined" != typeof browser ? browser.runtime : chrome.runtime;
    try {
      return await new Promise((o, c) => {
        n.sendMessage(
          {
            source: e,
            type: t,
            data: a,
          },
          (e) => {
            if (n.lastError) {
              c(new Error(`Error sending message: ${n.lastError.message}`));
            } else {
              o(e);
            }
          },
        );
      });
    } catch (e) {
      console.error(`[messageHelpers] Error in sending message: ${e.message}`);
      throw e;
    }
  }
  const a = async (e, t) => {
    const a =
      "undefined" != typeof browser
        ? browser.storage.local
        : chrome.storage.local;
    const n = "undefined" != typeof browser ? browser.runtime : chrome.runtime;
    try {
      const o = await a.get([e]);
      if (n.lastError) {
        throw new Error(`Error retrieving ${e}: ${n.lastError.message}`);
      }
      return null != o[e] ? o[e] : t;
    } catch (t) {
      console.error(`[storageHelpers] Error retrieving ${e}:`, t);
      throw t;
    }
  };
  Promise.resolve();
  async function n(e) {
    return new Promise((t) => setTimeout(t, e));
  }
  function o(e) {
    let t =
      arguments.length > 1 && undefined !== arguments[1]
        ? arguments[1]
        : "success";
    let a =
      arguments.length > 2 && undefined !== arguments[2] ? arguments[2] : null;
    let n = document.getElementById("captcha-message");
    if (!n) {
      n = document.createElement("div");
      n.id = "captcha-message";
      n.style.zIndex = "99999999";
      n.style.padding = "3px 3px";
      n.style.borderRadius = "3px";
      n.style.boxShadow = "0 2px 10px rgba(0, 0, 0, 0.2)";
      n.style.fontSize = "10px";
      n.style.fontWeight = "600";
      n.style.fontFamily = "Arial, sans-serif";
      n.style.textAlign = "center";
      n.style.whiteSpace = "nowrap";
      n.style.color = "white";
      n.style.top = "5px";
      if (a && a.parentElement) {
        n.style.position = "absolute";
        n.style.left = "2px";
        a.parentElement.appendChild(n);
      } else {
        n.style.position = "fixed";
        n.style.left = "10px";
        document.body.appendChild(n);
      }
    }
    n.innerText = "[VinhNguyen] " + e;
    n.style.background =
      o[t] || "linear-gradient(90deg, #6a11cb,rgb(191, 37, 252))";
    n.style.display = "block";
  }
  async function c(e) {
    let t =
      arguments.length > 1 && undefined !== arguments[1]
        ? arguments[1]
        : {
            timeout: 5000,
            maxRetries: 3,
          };
    try {
      const { timeout: a, maxRetries: o } = t;
      function i(e) {
        for (const [t, a] of Object.entries(c))
          if (e.includes(t)) {
            return a;
          }
        return "image/png";
      }
      if (
        e instanceof HTMLCanvasElement ||
        (e.tagName && "CANVAS" === e.tagName.toUpperCase())
      ) {
        try {
          if (0 === e.width || 0 === e.height) {
            console.log("Canvas rỗng hoặc không có kích thước");
            return "";
          }
          const r = e.getBoundingClientRect();
          const l = r.width;
          const s = r.height;
          const u = document.createElement("canvas");
          u.width = l;
          u.height = s;
          u.getContext("2d").drawImage(e, 0, 0, l, s);
          const d = u.toDataURL("image/png").split(",")[1];
          return d || (console.log("Không thể lấy base64 từ canvas"), "");
        } catch (f) {
          console.log("Lỗi khi chụp màn hình canvas:", f);
          return "";
        }
      }
      if (e instanceof Element) {
        try {
          const g = e.src;
          if (g && g.startsWith("data:image/")) {
            const p = g.split(",")[1];
            return p || (console.log("Base64 rỗng từ src của element"), "");
          }
          e = g || "";
        } catch (m) {
          console.log("Lỗi khi xử lý element:", m);
          return "";
        }
      }
      if ("string" == typeof e && e.startsWith("blob:")) {
        console.log("Da vao blob");
        try {
          return await new Promise((t) => {
            const a = new Image();
            a.setAttribute("crossOrigin", "anonymous");
            const n = setTimeout(() => {
              t("");
            }, 1000);
            a.onload = function () {
              console.log("Vao trong onload");
              clearTimeout(n);
              try {
                const a = document.createElement("canvas");
                a.width = this.naturalWidth;
                a.height = this.naturalHeight;
                a.getContext("2d").drawImage(this, 0, 0);
                const n = i(e);
                a.toBlob((e) => {
                  if (!e) {
                    return void t("");
                  }
                  const a = new FileReader();
                  a.onloadend = () => {
                    const e = a.result.split(",")[1];
                    t(e);
                  };
                  a.onerror = () => t("");
                  a.readAsDataURL(e);
                }, n);
              } catch (e) {
                console.log("Lỗi khi xử lý blob URL:", e);
                t("");
              }
            };
            a.onerror = () => {
              clearTimeout(n);
              t("");
            };
            a.src = e;
            console.log("This is img:");
            console.log("img src:", a.src);
          });
        } catch (w) {
          console.log("Lỗi khi xử lý blob URL:", w);
          return "";
        }
      }
      if ("string" == typeof e) {
        console.log("Vao den input string:");
        try {
          for (let y = 0; y < o; y++) {
            try {
              const k = new AbortController();
              const b = setTimeout(() => k.abort(), a);
              const v = await fetch(e, {
                signal: k.signal,
              });
              clearTimeout(b);
              if (!v.ok) {
                throw new Error(`HTTP error ${v.status}`);
              }
              const T = await v.blob();
              return await new Promise((e, t) => {
                const a = new FileReader();
                a.onloadend = () => e(a.result.split(",")[1]);
                a.onerror = () => t(new Error("Failed to read blob as base64"));
                a.readAsDataURL(T);
              });
            } catch (E) {
              if (y === o - 1) {
                console.log("Hết lượt thử fetch:", E);
                return "";
              }
              await n(500);
            }
          }
        } catch (S) {
          console.log("Lỗi khi fetch URL:", S);
          return "";
        }
      }
      console.log("Đầu vào không được hỗ trợ:", e);
      return "";
    } catch (_) {
      console.log("Lỗi chung trong fetchImageToBase64:", _);
      return "";
    }
  }
  function i(e, t) {
    return new Promise((a) => {
      const n = Date.now();
      const o = setInterval(() => {
        for (const t of e) {
          if (document.querySelector(t)) {
            clearInterval(o);
            return void a(true);
          }
        }
        if (Date.now() - n >= t) {
          clearInterval(o);
          a(false);
        }
      }, 500);
    });
  }
  let r;
  let l;
  let s;
  let u;
  let h;
  let d;
  async function f() {
    console.log("Run setup tiktok...");
    r = await a(e.POWER_ON.key, e.POWER_ON.defaultValue);
    l = await a(e.API_KEY.key, e.API_KEY.defaultValue);
    const t = await a(e.TIKTOK.key, e.TIKTOK.defaultValue);
    s = t.delayClick;
    u = t.delaySwipe;
    h = t.loop;
    d = t.isActive;
    console.log("POWER_ON:", r);
    console.log("Da vao API_KEY:", l);
    console.log("Da vao IS_ACTIVE:", d);
  }
  console.log("Run tiktok...", window.location.href);
  let g = false;
  async function p() {
    for (console.log("Day la captchaRotate"); ; ) {
      await n(500);
      var innerImg;
      var outerImg = "";
      for (
        let e = 0;
        e < 10 &&
        null ==
          (outerImg = document.querySelector(
            '.captcha-disable-scroll .sc-jTzLTM img:first-of-type, img[data-testid="whirl-outer-img"]',
          ));
        e++
      ) {
        await n(1000);
      }
      innerImg = document.querySelector(
        '.captcha-disable-scroll .sc-jTzLTM img:last-of-type, img[data-testid="whirl-inner-img"]',
      );
      if (!outerImg || !innerImg) {
        return;
      }
      o("Found captchaRotate", "red", outerImg);
      var outerSrc = null;
      var innerSrc = null;
      for (
        let o = 0;
        o < 10 &&
        ((outerSrc = outerImg.src),
        (innerSrc = innerImg.src),
        "" === outerSrc || "" === innerSrc);
        o++
      ) {
        await n(1000);
      }
      if ("" === outerSrc || "" === innerSrc) {
        if (h) {
          document.querySelector(".secsdk_captcha_refresh").click();
          continue;
        }
        return;
      }

      const s = await rotateApiCall(await c(outerSrc), await c(innerSrc));
      console.log("Debug s:", s);
      if (!s) {
        if (h) {
          document.querySelector(".secsdk_captcha_refresh").click();
          continue;
        }
        return;
      }
      const dragDistance = 271 * parseFloat(s.rotate);
      var dragWrapper = document.querySelector("#secsdk-captcha-drag-wrapper");
      await E(dragWrapper, dragDistance);
      break;
    }
  }
  async function m() {
    for (console.log("captchaKeoTha"); ; ) {
      await n(500);
      var e;
      var t = "";
      for (
        let e = 0;
        e < 10 &&
        (null ==
          (t = document.querySelector(
            '[class*="captcha"]>[role="main"] [class*="cap-items-center "] img[class*="[210px]"]',
          )) ||
          A(
            '[class*="captcha"]>[role="main"] [class*="cap-items-center "] img[class*="[210px]"]',
          ));
        e++
      ) {
        await n(1000);
      }
      e = document.querySelector(
        '[class*="captcha"]>[role="main"] [class*="cap-items-center "] img[class*="[128px]"]',
      );
      if (!t || !e) {
        break;
      }
      o("Found captchaRotate_new", "red", t);
      var a = null;
      var i = null;
      for (
        let o = 0;
        o < 10 && ((a = t.src), (i = e.src), "" === a || "" === i);
        o++
      ) {
        await n(1000);
      }
      if ("" === a || "" === i) {
        if (h) {
          R();
          continue;
        }
        break;
      }

      const d = await rotateApiCall(await c(a), await c(i));
      console.log("Debug d:", d);
      if (!d) {
        if (h) {
          R();
          continue;
        }
        break;
      }
      var l = document.querySelector(
        '[class*="captcha"]>[role="main"] [class*="absolute"][draggable="true"]',
      );
      if (!l) {
        console.log(
          "❌ Không tìm thấy draggable element cho captchaRotate_new",
        );
        if (h) {
          R();
          continue;
        }
        break;
      }
      let f = parseFloat(d.rotate);
      if (isNaN(f)) {
        f = 0;
      }
      let slideBar = document.querySelector(RotateV2.SLIDE_BAR);
      let slideButton = document.querySelector(RotateV2.SLIDER_DRAG_BUTTON);
      let g;
      if (slideBar && slideButton) {
        const slideLength = slideBar.getBoundingClientRect().width;
        const iconLength = slideButton.getBoundingClientRect().width;
        g = (slideLength - iconLength) * f;
      } else {
        // Fallback: dùng parent của draggable element làm slide bar
        console.log("⚠️ RotateV2 selectors không match, dùng fallback...");
        const parentBar = l.parentElement;
        if (parentBar) {
          const barWidth = parentBar.getBoundingClientRect().width;
          const btnWidth = l.getBoundingClientRect().width;
          g = (barWidth - btnWidth) * f;
        } else {
          // Last resort: dùng fixed width 271
          g = 271 * f;
        }
      }
      console.log("📊 captchaRotate_new: rotate=" + f + ", distance=" + g);
      await S(l, g);
      break;
    }
  }
  async function w() {
    for (console.log("captchaKeoTha"); ; ) {
      await n(500);
      var e = null;
      for (
        let t = 0;
        t < 10 && null == (e = document.querySelector("#captcha-verify-image"));
        t++
      ) {
        await n(1000);
      }
      if (!e) {
        return;
      }
      o("Found captchaKeoTha", "red", e);
      var t = null;
      for (let a = 0; a < 10 && null == (t = e.src); a++) {
        await n(1000);
      }
      if (null === t) {
        if (h) {
          document.querySelector(".secsdk_captcha_refresh").click();
          continue;
        }
        return;
      }

      const r = await puzzleApiCall(await c(t));
      console.log("✅ API trả về proportion:", r);

      const puzzleImageEle = document.querySelector("#captcha-verify-image");
      const dragIcon =
        document.querySelector(
          "#secsdk-captcha-drag-wrapper > div:nth-child(2)",
        ) ||
        document.querySelector(
          "#secsdk-captcha-drag-wrapper .secsdk-captcha-drag-icon",
        );

      if (!puzzleImageEle || !dragIcon) {
        console.log("❌ Không tìm thấy element:", {
          puzzleImageEle: !!puzzleImageEle,
          dragIcon: !!dragIcon,
          wrapperExists: !!document.querySelector(
            "#secsdk-captcha-drag-wrapper",
          ),
        });
        await n(1000);
        continue;
      }

      let f = parseFloat(r);
      const puzzleRect = puzzleImageEle.getBoundingClientRect();
      const iconRect = dragIcon.getBoundingClientRect();

      // Vị trí đích (tính từ cạnh trái puzzle image)
      const targetX = f * puzzleRect.width;

      // Vị trí hiện tại của icon (relative to puzzle)
      const currentX = iconRect.left - puzzleRect.left;

      // Khoảng cách cần kéo
      const g = targetX - currentX - iconRect.width / 2;

      console.log("📊 Chi tiết kéo:", {
        proportion: f,
        puzzleWidth: puzzleRect.width,
        puzzleLeft: puzzleRect.left,
        iconWidth: iconRect.width,
        iconLeft: iconRect.left,
        currentX: currentX,
        targetX: targetX,
        distanceToMove: g,
        calculation: `targetX(${targetX}) - currentX(${currentX}) - iconWidth/2(${iconRect.width / 2}) = ${g}`,
      });

      console.log("🎯 Bắt đầu kéo element:", dragIcon);
      await S(dragIcon, g);
      console.log("✅ Đã kéo xong");
      break;
    }
  }
  async function y() {
    for (console.log("captchaKeoTha_new"); ; ) {
      await n(500);
      var e = null;
      for (
        let t = 0;
        t < 10 &&
        (null == (e = document.querySelector("#captcha-verify-image")) ||
          A("#captcha-verify-image"));
        t++
      ) {
        await n(1000);
      }
      if (!e) {
        return;
      }
      o("Found captchaKeoTha_new", "red", e);
      var t = null;
      for (let a = 0; a < 10 && null == (t = e.src); a++) {
        await n(1000);
      }
      if (null === t) {
        if (h) {
          R();
          continue;
        }
        return;
      }

      const r = await puzzleApiCall(await c(t));
      console.log("Debug r:", r);
      if (!r) {
        if (h) {
          document.querySelector(".secsdk_captcha_refresh").click();
          continue;
        }
        return;
      }

      const puzzleImageEle = document.querySelector("#captcha-verify-image");
      const dragIcon =
        document.querySelector(
          "#secsdk-captcha-drag-wrapper > div:nth-child(2)",
        ) ||
        document.querySelector(
          "#secsdk-captcha-drag-wrapper .secsdk-captcha-drag-icon",
        ) ||
        document.querySelector(
          '[class*="captcha"]>[role="main"] [class*="absolute"][draggable="true"]',
        );

      if (!puzzleImageEle || !dragIcon) {
        console.log(
          "❌ Không tìm thấy puzzleImageEle hoặc dragIcon (new), retry...",
        );
        await n(1000);
        continue;
      }

      let f = parseFloat(r);
      const puzzleRect = puzzleImageEle.getBoundingClientRect();
      const iconRect = dragIcon.getBoundingClientRect();

      // Vị trí đích (tính từ cạnh trái puzzle image) - có hệ số 0.8
      const targetX = f * puzzleRect.width * 0.8;

      // Vị trí hiện tại của icon (relative to puzzle)
      const currentX = iconRect.left - puzzleRect.left;

      // Khoảng cách cần kéo
      const g = targetX - currentX - iconRect.width / 2;

      console.log("📊 Chi tiết kéo (new):", {
        proportion: f,
        puzzleWidth: puzzleRect.width,
        puzzleLeft: puzzleRect.left,
        iconWidth: iconRect.width,
        iconLeft: iconRect.left,
        currentX: currentX,
        targetX: targetX,
        distanceToMove: g,
        calculation: `targetX(${targetX}) - currentX(${currentX}) - iconWidth/2(${iconRect.width / 2}) = ${g}`,
      });

      console.log("🎯 Bắt đầu kéo element (new):", dragIcon);
      await S(dragIcon, g);
      console.log("✅ Đã kéo xong (new)");
      break;
    }
  }
  async function k() {
    for (console.log("captcha3D"); ; ) {
      await n(500);
      var e = null;
      for (
        let t = 0;
        t < 10 &&
        (null == (e = document.querySelector("#captcha-verify-image")) ||
          A('[class*="captcha_verify_container"] img'));
        t++
      ) {
        await n(1000);
      }
      if (!e) {
        return;
      }
      o("Found captcha3D", "red", e);
      var t = null;
      for (
        let a = 0;
        a < 10 &&
        (await n(1000), !(null != (t = e.src) && e.width > 0 && e.height > 0));
        a++
      ) {}
      if (null === t) {
        if (h) {
          document.querySelector(".secsdk_captcha_refresh").click();
          continue;
        }
        return;
      }

      const i = await shapesApiCall(await c(t));
      console.log("Debug i:", i);
      if (!i) {
        if (h) {
          document.querySelector(".secsdk_captcha_refresh").click();
          continue;
        }
        return;
      }
      clickByProportion(e, i.pointA.prop.x, i.pointA.prop.y);
      await n(s);
      clickByProportion(e, i.pointB.prop.x, i.pointB.prop.y);
      await n(s);
      document
        .querySelector('div[class*="verify-captcha-submit-button" i]')
        .click();
      break;
    }
  }
  async function b() {
    for (console.log("captcha3D_new"); ; ) {
      await n(500);
      var e = null;
      for (
        let t = 0;
        t < 15 &&
        (null ==
          (e = document.querySelector(
            '[class*="captcha-verify-container"] img',
          )) ||
          A('[class*="captcha-verify-container"] img'));
        t++
      ) {
        await n(1000);
      }
      if (!e) {
        return;
      }
      o("Found captcha3D_new", "red", e);
      var t = null;
      for (
        let a = 0;
        a < 15 &&
        (await n(1000), !(null != (t = e.src) && e.width > 0 && e.height > 0));
        a++
      ) {}
      if (null === t) {
        if (h) {
          R();
          continue;
        }
        return;
      }

      const r = await shapesApiCall(await c(t));
      console.log("Debug r:", r);
      if (!r) {
        if (h) {
          R();
          continue;
        }
        return;
      }

      clickByProportion(e, r.pointA.prop.x, r.pointA.prop.y);
      await n(s);
      clickByProportion(e, r.pointB.prop.x, r.pointB.prop.y);
      await n(s);
      document
        .querySelector(
          '[class*="captcha-verify-container"] [class*="cap-relative"] [class="TUXButton-label"]',
        )
        .click();
      break;
    }
  }
  async function loopUntilCaptchaGone() {
    let tryCount = 0;

    while (true) {
      // Nếu CAPTCHA biến mất hoàn toàn thì thoát
      const captchaRoot = document.querySelector(
        '[role="dialog"][class*="captcha"]',
      );
      if (!captchaRoot) {
        await n(1500);
        continue;
      }
      tryCount++;
      console.log(`🔁 Bắt đầu xử lý CAPTCHA lần #${tryCount}`);

      // Phân loại CAPTCHA và gọi hàm tương ứng
      if (
        document.querySelector(
          '.captcha-disable-scroll .sc-jTzLTM img, img[data-testid="whirl-outer-img" i]',
        )
      ) {
        console.log("🔎 Phát hiện captchaRotate");
        await p();
      } else if (
        document.querySelector('img[class*="captcha_verify_img_slide" i]')
      ) {
        console.log("🔎 Phát hiện captchaKeoTha");
        await w();
      } else if (
        document.querySelector('div[class*="verify-captcha-submit-button" i]')
      ) {
        console.log("🔎 Phát hiện captcha3D");
        await k();
      } else if (
        document.querySelector(
          '[class*="captcha"]>[role="main"] [class="cap-flex cap-absolute "][style*="left: 0px;"]',
        ) &&
        document.querySelectorAll(
          '[class*="captcha"]>[role="main"] [class*="cap-relative"] img',
        ).length === 2
      ) {
        console.log("🔎 Phát hiện captchaKeoTha_new");
        await y();
      } else if (
        document.querySelector(
          '[class*="captcha-verify-container"] [class="TUXButton-label"]',
        )?.textContent === "Confirm" ||
        document.querySelector(
          '[class*="captcha"]>[role="main"] img[class*="cap-w-full cap-h-auto"]',
        )
      ) {
        console.log("🔎 Phát hiện captcha3D_new");
        await b();
      } else if (
        document.querySelectorAll(
          '[class*="captcha"]>[role="main"] [class*="cap-items-center "] img',
        ).length >= 2
      ) {
        console.log("🔎 Phát hiện captchaRotate_new");
        await m();
      } else {
        console.log("⏳ CAPTCHA không xác định hoặc chưa load → đợi thêm");
        await n(1000);
        continue;
      }

      // Đợi 1 chút để CAPTCHA load lại nếu sai
      await n(1500);
    }
  }
  async function T(e) {
    let t =
      arguments.length > 1 && undefined !== arguments[1] ? arguments[1] : 100;
    let a =
      arguments.length > 2 && undefined !== arguments[2] ? arguments[2] : 5000;
    const n = Date.now();
    return (async function o() {
      return (
        !!document.querySelector(e) ||
        (!(Date.now() - n > a) &&
          (await new Promise((e) => setTimeout(e, t)), o()))
      );
    })();
  }
  function E(e, t) {
    return new Promise((a) => {
      var n = new MouseEvent("mousedown", {
        bubbles: true,
      });
      e.dispatchEvent(n);
      var c = 0;
      !(function n() {
        c += 1;
        var i = new MouseEvent("mousemove", {
          bubbles: true,
          clientX: c,
          clientY: 0,
        });
        e.dispatchEvent(i);
        if (c < t) {
          setTimeout(n, u);
        } else {
          var r = new MouseEvent("mouseup", {
            bubbles: true,
          });
          e.dispatchEvent(r);
          a();
        }
      })();
    });
  }
  function S(e, distance) {
    return new Promise((resolve) => {
      console.log("🔧 Hàm S() được gọi - element:", e, "distance:", distance);

      const rect = e.getBoundingClientRect();
      const startX = rect.left + rect.width / 2;
      const startY = rect.top + rect.height / 2;
      const endX = startX + distance;
      const endY = startY;
      const offset = 3 + Math.random() * 2; // 3–5px

      // Override isTrusted để bypass TikTok's check
      const origIsTrusted = Object.getOwnPropertyDescriptor(
        Event.prototype,
        "isTrusted",
      );
      Object.defineProperty(Event.prototype, "isTrusted", {
        get: () => true,
        configurable: true,
      });

      function dispatchBoth(type, x, y) {
        const pointerType = type.replace("mouse", "pointer");
        const isUp = type === "mouseup";
        const commonProps = {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
          clientX: x,
          clientY: y,
          screenX: x + window.screenX,
          screenY: y + window.screenY,
          pageX: x + window.scrollX,
          pageY: y + window.scrollY,
          button: 0,
          buttons: isUp ? 0 : 1,
        };
        e.dispatchEvent(
          new PointerEvent(pointerType, {
            ...commonProps,
            pointerId: 1,
            pointerType: "mouse",
            isPrimary: true,
            pressure: isUp ? 0 : 0.5,
            width: 1,
            height: 1,
          }),
        );
        e.dispatchEvent(new MouseEvent(type, commonProps));
        // Touch event fallback
        try {
          const touchType =
            type === "mousedown"
              ? "touchstart"
              : type === "mouseup"
                ? "touchend"
                : "touchmove";
          const touch = new Touch({
            identifier: 0,
            target: e,
            clientX: x,
            clientY: y,
            pageX: x,
            pageY: y,
          });
          e.dispatchEvent(
            new TouchEvent(touchType, {
              bubbles: true,
              cancelable: true,
              touches: isUp ? [] : [touch],
              changedTouches: [touch],
            }),
          );
        } catch (te) {}
      }

      // Restore isTrusted sau khi hoàn tất
      function restoreIsTrusted() {
        if (origIsTrusted) {
          Object.defineProperty(Event.prototype, "isTrusted", origIsTrusted);
        }
      }

      // Nhấn chuột xuống
      dispatchBoth("mousedown", startX, startY);
      console.log("⬇️ MouseDown tại:", startX, startY);

      // Giữ 0.1s
      setTimeout(() => {
        // Kéo nhanh đến gần đích
        dispatchBoth("mousemove", endX - offset, startY + 2);

        // === GIAI ĐOẠN 1: Lắc nhẹ quanh điểm gần đích ===
        let step = endX - offset;
        const phase1 = () => {
          if (step >= endX + offset) {
            return phase2();
          }
          step += 1;
          dispatchBoth("mousemove", step, startY);
          setTimeout(phase1, Math.random() * 10);
        };

        // === GIAI ĐOẠN 2: Lắc lại theo hướng ngược ===
        const phase2 = () => {
          let step = endX + offset;
          const moveBack = () => {
            if (step <= endX) {
              return phase3();
            }
            step -= 1;
            dispatchBoth("mousemove", step, startY);
            setTimeout(moveBack, Math.random() * 10);
          };
          moveBack();
        };

        // === GIAI ĐOẠN 3: Dao động 2–3 lần quanh đích ===
        const phase3 = () => {
          let count = 0;
          const repeat = 2 + Math.floor(Math.random() * 2);

          const shake = () => {
            if (count >= repeat) {
              // Di chuyển đến đúng vị trí cuối
              dispatchBoth("mousemove", endX, startY);
              setTimeout(() => {
                // Thả chuột
                dispatchBoth("mouseup", endX, endY);
                console.log("⬆️ MouseUp tại:", endX, endY);
                restoreIsTrusted();
                resolve();
              }, 500);
              return;
            }

            // Lắc trái phải ±offset
            for (let dir of [1, -1]) {
              const shakeY =
                startY + (Math.random() > 0.5 ? 1 : -1) * Math.random() * 2;
              dispatchBoth("mousemove", endX + dir * offset, shakeY);
            }

            count++;
            setTimeout(shake, 80 + Math.random() * 40);
          };

          shake();
        };

        phase1();
      }, 100);
    });
  }
  function clickByProportion(el, px, py) {
    let rect = el.getBoundingClientRect();
    let clickX = rect.left + px * rect.width;
    let clickY = rect.top + py * rect.height;
    let ev = new MouseEvent("click", {
      bubbles: true,
      clientX: clickX,
      clientY: clickY,
    });
    el.dispatchEvent(ev);
  }
  function _(e, t, a) {
    var n = e.getBoundingClientRect();
    var o = n.left + t;
    var c = n.top + a;
    var i = new MouseEvent("click", {
      bubbles: true,
      clientX: o,
      clientY: c,
    });
    e.dispatchEvent(i);
  }
  function R() {
    var e = document.querySelectorAll(
      '[class*="captcha-verify-container"] button',
    );
    for (var t = 0; t < e.length; t++) {
      if (e[t].querySelector('[d*="M56"]')) {
        e[t].click();
        break;
      }
    }
  }
  function A(e) {
    const t = document.querySelector(e);
    return t
      ? "IMG" === t.tagName || "IFRAME" === t.tagName
        ? !t.complete
        : !!t.classList.contains("loading")
      : (console.warn(`Phần tử với selector "${e}" không tồn tại.`), false);
  }
  function I(e) {
    if (!e) {
      console.warn("Không tìm thấy phần tử!");
      return null;
    }
    const t = e.parentElement;
    if (!t) {
      console.warn("Phần tử không có cha hợp lệ!");
      return null;
    }
    return t.clientWidth - e.clientWidth;
  }

  async function q(e, a) {
    const n = JSON.stringify({
      clientKey: l,
      taskId: e,
    });
    try {
      const e = await t("TIKTOK", "getTaskResult", {
        data: n,
        timeWait: a,
      });
      return e
        ? "fail" === e.status
          ? (console.error("[tiktok] API error:", e), null)
          : e.solution
            ? e.solution
            : (console.error("[tiktok] Invalid API response: missing solution"),
              null)
        : (console.error("[tiktok] No result returned from getTaskResult"),
          null);
    } catch (e) {
      console.error("[tiktok] Failed to get task result:", e);
      return null;
    }
  }
  new MutationObserver(async () => {
    const found = document.querySelector('[role="dialog"][class*="captcha"]');
    if (found && !g) {
      g = true;
      console.log("🚨 CAPTCHA xuất hiện → bắt đầu xử lý...");
      try {
        await loopUntilCaptchaGone();
      } catch (err) {
        console.error("❌ Lỗi khi giải CAPTCHA:", err);
      } finally {
        g = false;
        console.log("🛑 Xử lý CAPTCHA xong");
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
  (async () => {
    await f();
  })();
})();
