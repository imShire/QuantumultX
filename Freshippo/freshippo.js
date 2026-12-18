/*
 * 脚本名称：盒马去广告与页面精简（Quantumult X 版）
 * 参考来源：xingjiu29/Freshippo（Loon 版）、niu93/surge-modules（Surge 版）
 * 功能说明：移除开屏广告、弹窗推广楼层，精简首页/搜索页/我的页/购物车页，支持自定义我的页卡片
 * 使用说明：
 *   1. 在 QX 配置 [rewrite_local] 中引入同目录 Freshippo.conf 的规则，并在 [mitm] 中加入 acs-m.freshippo.com
 *   2. QX 不支持 Surge/Loon 的 $argument 传参，如需保留「会员卡」或「常用工具栏」，直接修改下方常量，
 *      或在 QX 偏好设置中写入同名键值（true/false）：
 *      $persistentStore.write("false", "mine_hide_member_card");
 *      $persistentStore.write("false", "mine_hide_toolbar");
 */

// ==================== 自定义开关（true = 隐藏，false = 显示） ====================
const HIDE_MEMBER_CARD = true; // 我的页隐藏「会员卡 / 会员中心入口」
const HIDE_TOOLBAR = true;     // 我的页隐藏「常用工具栏」（客服小蜜 / 发票中心等）
// ===============================================================================

(function () {
    "use strict";

    // 阶段一：请求头重写（强制 gzip 并移除字典压缩头，确保 QX 能拿到明文 JSON）
    if (typeof $response === "undefined") {
        if (typeof $request !== "object" || !$request.headers) {
            $done({});
            return;
        }
        const headers = Object.assign({}, $request.headers);
        for (const key of Object.keys(headers)) {
            const lower = key.toLowerCase();
            if (lower === "accept-encoding") {
                headers[key] = "gzip";
            } else if (lower === "available-dictionary" || lower === "x-zstd" || lower === "x-dictionary") {
                delete headers[key];
            }
        }
        $done({ headers: headers });
        return;
    }

    // 阶段二：响应体清洗
    const url = ($request && $request.url) ? String($request.url) : "";
    const body = (typeof $response.body === "string") ? $response.body : "";

    if (!body) {
        $done({});
        return;
    }

    function toBool(v, def) {
        if (v === undefined || v === null || v === "") return def;
        if (typeof v === "boolean") return v;
        const s = String(v).toLowerCase().trim();
        if (s === "true" || s === "1" || s === "yes" || s === "on") return true;
        if (s === "false" || s === "0" || s === "no" || s === "off") return false;
        return def;
    }

    function getPref(key, def) {
        try {
            if (typeof $prefs !== "undefined" && typeof $prefs.valueForKey === "function") {
                return toBool($prefs.valueForKey(key), def);
            }
        } catch (e) { }
        return def;
    }

    const hideMemberCard = getPref("mine_hide_member_card", HIDE_MEMBER_CARD);
    const hideToolbar = getPref("mine_hide_toolbar", HIDE_TOOLBAR);

    let j;
    try {
        j = JSON.parse(body);
    } catch (e) {
        console.log("❌ [盒马去广告] JSON 解析失败: " + e);
        $done({});
        return;
    }

    if (!j || typeof j !== "object") {
        $done({});
        return;
    }

    // 需要整体移除的楼层标题
    const BLOCK_TITLES = [
        "新人商品2023",
        "新人三单券2023",
        "搜索底纹",
        "文字搜索发现",
        "搜索热榜",
        "互动专区1",
        "三排圈",
        "一拖四"
    ];
    if (hideMemberCard) BLOCK_TITLES.push("会员中心入口");
    if (hideToolbar) BLOCK_TITLES.push("常用工具栏");

    const BLOCK_INNER = ["双12", "今日疯抢", "轻松下厨房"];
    const SPLASH_BIZ = ["poweron_ad", "powerOnAd", "startup", "explosion_screen"];
    const AD_FEED_TYPES = ["3"];

    let changed = false;

    function matchAny(t, list) {
        if (typeof t !== "string") return false;
        for (let i = 0; i < list.length; i++) {
            if (t.indexOf(list[i]) >= 0) return true;
        }
        return false;
    }

    function isAdFeedScene(sc) {
        try {
            const cs = sc.content;
            if (!Array.isArray(cs)) return false;
            for (let i = 0; i < cs.length; i++) {
                if (matchAny(String(cs[i].feedStreamType || ""), AD_FEED_TYPES)) return true;
            }
        } catch (e) { }
        return false;
    }

    function innerHit(o) {
        try {
            const s = JSON.stringify(o);
            if (s.length > 60000) return false;
            return matchAny(s, BLOCK_INNER);
        } catch (e) { }
        return false;
    }

    function dropFromArray(arr) {
        for (let i = arr.length - 1; i >= 0; i--) {
            const el = arr[i];
            if (!el || typeof el !== "object") continue;
            if (matchAny(el.title, BLOCK_TITLES) || (el.title && matchAny(String(el.title), BLOCK_INNER))) {
                arr.splice(i, 1);
                changed = true;
                continue;
            }
            if (el.bizCode === "bottom_feed_stream" && isAdFeedScene(el)) {
                arr.splice(i, 1);
                changed = true;
                continue;
            }
            if (Array.isArray(el.subScenes)) {
                for (let k = el.subScenes.length - 1; k >= 0; k--) {
                    if (innerHit(el.subScenes[k])) {
                        el.subScenes.splice(k, 1);
                        changed = true;
                    }
                }
            }
        }
    }

    let handled = false;

    // 1. 开屏广告（querysinglepage）
    if (url.indexOf("querysinglepage") >= 0) {
        const scenes = (j.data || {}).scenes;
        if (Array.isArray(scenes)) {
            for (let s = scenes.length - 1; s >= 0; s--) {
                const code = String(scenes[s].bizCode || "");
                if (matchAny(code, SPLASH_BIZ)) {
                    scenes.splice(s, 1);
                    changed = true;
                }
            }
        }
        handled = true;
    }

    // 2. 底部瀑布流（购物车 / 我的页推荐）
    if (!handled && url.indexOf("querytabfeedstream") >= 0) {
        const pageName = String((j.data || {}).pageName || "");
        if ((pageName.indexOf("购物车") >= 0 || pageName.indexOf("我的") >= 0) && Array.isArray((j.data || {}).scenes)) {
            j.data.scenes = [];
            changed = true;
        }
        handled = true;
    }

    // 3. 无店 banner
    if (!handled && url.indexOf("querynoshopbanner") >= 0) {
        if (j.data && j.data.model && Array.isArray(j.data.model.banners) && j.data.model.banners.length > 0) {
            j.data.model.banners = [];
            j.data.empty = "true";
            j.data.successAndHasData = "false";
            changed = true;
        }
        handled = true;
    }

    // 4. 新版频道页瀑布流
    if (!handled && url.indexOf("querychannelfeedstream") >= 0) {
        if (j.data && Array.isArray(j.data.scenes) && j.data.scenes.length > 0) {
            j.data.scenes = [];
            changed = true;
        }
        handled = true;
    }

    // 5. 首页 / 新版首页 / 搜索页 / 搜索底纹 / 我的页：递归清理推广楼层
    if (!handled) {
        (function walk(o, depth) {
            if (!o || typeof o !== "object" || depth > 10) return;
            if (Array.isArray(o)) {
                dropFromArray(o);
                for (let i = 0; i < o.length; i++) walk(o[i], depth + 1);
                return;
            }
            for (const key in o) {
                if (Object.prototype.hasOwnProperty.call(o, key)) walk(o[key], depth + 1);
            }
        })(j, 0);
    }

    if (changed) {
        $done({ body: JSON.stringify(j) });
    } else {
        $done({});
    }
})();
