/** PayPilot API Library
 * @author IFTC-XLKJ
 * @version 0.0.1
 * @license MIT
 */

/** Configuration for PayPilot API */
type Config = {
    /** Optional merchant number for PayPilot API */
    merchantNo?: string;
    /** Optional polling interval in milliseconds */
    pollInterval?: number | BaseConfig["DEFAULT_POLL_INTERVAL"];
}

/** Base configuration for PayPilot API */
type BaseConfig = {
    BASE_URL: string;
    API_URL: string;
    PAYPILOT_API: string;
    DEFAULT_POLL_INTERVAL: number;
}

const CONFIG: BaseConfig = Object.freeze({
    BASE_URL: "https://uni.inspiria.cn",
    API_URL: "/api/",
    PAYPILOT_API: "/api/apps/paypilot",
    DEFAULT_POLL_INTERVAL: 2000,
});

class PayPilot {
    config: Config;
    orderNo: string | null;
    pollToken: string | null;
    expireAt: number
    timer: ReturnType<typeof setTimeout> | null;
    polling: boolean;
    readonly #events: Record<string, Function[]> = {};
    readonly #on = (eventName: string, callback: Function) => {
        if (!eventName || typeof callback !== "function") return this.#fail("Invalid event registration");
        if (!this.#events[eventName]) {
            this.#events[eventName] = [];
        }
        this.#events[eventName].push(callback);
    }
    readonly #emit = (eventName: string, ...data: any) => {
        if (this.#events[eventName]) {
            this.#events[eventName].forEach(callback => callback(data));
        }
    }
    constructor(config = {
        merchantNo: "",
        pollInterval: CONFIG.DEFAULT_POLL_INTERVAL,
    }) {
        this.config = { ...config };
        if (!this.config.merchantNo) {
            throw new Error("Merchant number is required for PayPilot API.");
        }
        this.orderNo = null;
        this.pollToken = null;
        this.expireAt = 0;
        this.timer = null;
        this.polling = false;
    }
    #log(msg: any) {
        console.log("[PayPilot Log]", msg);
    }
    #fail(msg: any, code: number | string = "ERROR") {
        this.#stopPoll();
        console.error("[PayPilot Error]", code, msg);
        this.#emit("error", { error: msg, code: code });
    }
    /**
     * 发起支付
     * @param {number} amount - 金额(分)
     * @param {string} title - 商品描述
     * @param {string} channel - 支付渠道 (alipay_wap / wechat_jsapi / wechat_native)
     */
    async pay(amount: number, title = "在线支付", channel = "wechat_jsapi") {
        const amountNum = Number(amount);
        if (!amountNum || amountNum < 1) return this.#fail("金额无效", 400);
        if (!this.config.merchantNo) return this.#fail("未配置商户标识", 400);
        if (!isCryptoAvailable()) return this.#fail("当前环境不支持加密轮询 (WebCrypto)", 500);
        this.#stopPoll();
        this.orderNo = null;
        this.pollToken = null;
        try {
            this.#log("正在创建订单... channel=" + channel);
            const orderData = await createOrder(this.config.merchantNo, amountNum, title, channel);
            this.orderNo = orderData.order_no;
            this.pollToken = orderData.poll_token;
            this.expireAt = 1000 * (orderData.expire_at || 0);
            this.#log("订单已创建: " + this.orderNo + " pay_type=" + orderData.pay_type);
            this.#emit("qrcode", orderData.code_url, this.orderNo, orderData.pay_type);
            this.#startPoll();
        } catch (err) {
            this.#fail("创建订单失败: " + (err as Error).message || err, "CREATE_FAILED");
        }
    }
    readonly #startPoll = () => {
        this.polling = true;
        this.#pollOnce();
    };
    readonly #stopPoll = () => {
        this.polling = false;
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    };
    readonly #pollStatus = async () => {
        if (!this.orderNo || !this.pollToken) return this.#fail("无有效订单");
        await this.#pollOnce(true);
    }
    readonly #pollOnce = async (isManual = false) => {
        if (!this.orderNo || !this.pollToken) return;
        try {
            const encryptedData = await pollOrderStatus(this.orderNo, this.pollToken);
            const keyBytes = await sha256Bytes(this.pollToken);
            const decryptedJson = await aesGcmDecrypt(keyBytes, encryptedData.nonce, encryptedData.ciphertext);
            const statusData = JSON.parse(decryptedJson);
            this.#log("订单状态更新: " + statusData.status);
            switch (statusData.status) {
                case "paid":
                    this.#stopPoll();
                    this.#emit("success", {
                        status: "paid",
                        amount: statusData.amount,
                        paidAt: statusData.paid_at
                    }, this.orderNo);
                    break;
                case "closed":
                case "expired":
                    this.#stopPoll();
                    this.#emit("closed", this.orderNo);
                    break;
                default:
                    if (this.expireAt && Date.now() > this.expireAt) {
                        this.#stopPoll();
                        this.#emit("closed", this.orderNo);
                    } else {
                        if (!isManual) this.#emit("pending", this.orderNo);
                        this.#scheduleNext();
                    }
            }
        } catch (err) {
            this.#log("轮询出错: " + (err as Error).message || err);
            if (!isManual) this.#scheduleNext();
        }
    }
    readonly #scheduleNext = () => {
        if (this.polling) {
            this.timer = setTimeout(() => this.#pollOnce(), this.config.pollInterval || CONFIG.DEFAULT_POLL_INTERVAL);
        }
    }
    readonly #getOrderNo = () => {
        return this.orderNo || "";
    }
}

export default PayPilot;

if (typeof window !== "undefined") {
    (window as any).PayPilot = PayPilot;
}

function isCryptoAvailable() {
    const win = window;
    return !!(win.crypto && win.crypto.subtle && win.TextEncoder && win.TextDecoder && win.atob);
}
function base64ToBytes(base64: string) {
    const binString = atob(base64);
    const size = binString.length;
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
        bytes[i] = binString.charCodeAt(i);
    }
    return bytes;
}
async function sha256Bytes(data: string) {
    const encoder = new TextEncoder();
    const hashBuffer = await crypto.subtle.digest("SHA-256", encoder.encode(data));
    return new Uint8Array(hashBuffer);
}
async function aesGcmDecrypt(key: Uint8Array<ArrayBuffer>, ivBase64: string, ciphertextBase64: string) {
    if (!crypto.subtle) throw new Error("WebCrypto 不可用");
    const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "AES-GCM" }, false, ["decrypt"]);
    const iv = base64ToBytes(ivBase64);
    const data = base64ToBytes(ciphertextBase64);
    const decryptedBuffer = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv }, cryptoKey, data);
    const decoder = new TextDecoder();
    return decoder.decode(decryptedBuffer);
}
async function handleResponse(response: Response) {
    const data = await response.json();
    if (!response.ok || data.code !== 0) {
        throw new Error(data.message || `请求失败 (${response.status})`);
    }
    return data.data;
}
async function createOrder(merchantNo: string, amount: number, title: string, channel = "wechat_native") {
    const url = CONFIG.BASE_URL + CONFIG.PAYPILOT_API + "/public/orders";
    const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            merchant_no: merchantNo,
            amount: amount,
            title: title,
            channel: channel
        })
    });
    return handleResponse(response);
}
async function pollOrderStatus(orderNo: string, pollToken: string) {
    const url = `${CONFIG.BASE_URL}${CONFIG.PAYPILOT_API}/public/orders/${orderNo}`;
    const response = await fetch(url, {
        method: "GET",
        headers: { "X-Poll-Token": pollToken }
    });
    return handleResponse(response);
}