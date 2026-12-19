import { supabaseConfig, supabaseRequest } from "./supabase";
export { supabaseConfig, supabaseRequest } from "./supabase";
import { createHmac, timingSafeEqual } from "node:crypto";
import { APP_URL, miniAppWebUrl } from "./telegram-links";

export type TelegramUser = {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
  photo_url?: string;
};

export function verifyTelegramInitData(initData: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  if (!initData || initData.length > 16_384) throw new Error("Invalid initData");

  const params = new URLSearchParams(initData);
  const suppliedHash = params.get("hash");
  const authDate = Number(params.get("auth_date"));
  if (!suppliedHash || !Number.isFinite(authDate)) throw new Error("Missing Telegram signature");
  if (Math.abs(Math.floor(Date.now() / 1000) - authDate) > 86_400) throw new Error("Telegram session expired");

  params.delete("hash");
  const checkString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(token).digest();
  const calculatedHash = createHmac("sha256", secretKey).update(checkString).digest("hex");
  const expected = Buffer.from(calculatedHash, "hex");
  const received = Buffer.from(suppliedHash, "hex");
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    throw new Error("Invalid Telegram signature");
  }

  const rawUser = params.get("user");
  if (!rawUser) throw new Error("Telegram user is missing");
  const user = JSON.parse(rawUser) as TelegramUser;
  if (!Number.isSafeInteger(user.id) || user.id <= 0) throw new Error("Invalid Telegram user ID");
  return user;
}

export async function sendTelegramMessage(telegramId: number, message: string, inlineKeyboard?: Array<Array<{text:string;url:string}>>, imageUrl?:string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !Number.isSafeInteger(telegramId) || telegramId <= 0) return false;
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${imageUrl?"sendPhoto":"sendMessage"}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: telegramId, ...(imageUrl?{photo:imageUrl,caption:message.slice(0,1000)}:{text:message,disable_web_page_preview:true}), ...(inlineKeyboard?.length ? { reply_markup: { inline_keyboard: inlineKeyboard.map(row=>row.map(button=>{try{const url=new URL(button.url);return url.origin===APP_URL?{text:button.text,web_app:{url:button.url}}:button;}catch{return button;}})) } } : {}) }),
      cache: "no-store",
    });
    const result=await response.json();
    if(!response.ok||!result.ok)return false;
    if(imageUrl&&message.length>1000)return sendTelegramMessage(telegramId,message.slice(1000),inlineKeyboard);
    return true;
  } catch {
    return false;
  }
}

export async function sendTelegramPost(telegramId:number, message:string, listingId:string) {
  const token=process.env.TELEGRAM_BOT_TOKEN;
  if(!token)return false;
  const response=await fetch(`https://api.telegram.org/bot${token}/sendPhoto`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:telegramId,photo:`${APP_URL}/api/telegram/card?ad=${encodeURIComponent(listingId)}`,caption:message.slice(0,1000),reply_markup:{inline_keyboard:[[{text:"Открыть объявление в Telegram",web_app:{url:miniAppWebUrl("ad",listingId)}}]]}}),cache:"no-store"});
  if(response.ok)return true;
  return sendTelegramMessage(telegramId,message,[[{text:"Открыть объявление в Telegram",url:miniAppWebUrl("ad",listingId)}]]);
}

const OWNER_ID = 998579758;
const sessionProfileColumns = "telegram_id,username,first_name,last_name,photo_url,miniapp_started_at,verified,profile_description,profile_cover_url,profile_background_url,profile_text_color,profile_theme_key,profile_personal_background_url,profile_updated_at";

async function loadVerifiedSession(initData: string) {
  const signed = verifyTelegramInitData(initData);
  const id = signed.id;
  const [users, roles, shops, bans] = await Promise.all([
    supabaseRequest(`marketplace_users?telegram_id=eq.${id}&select=${sessionProfileColumns}&limit=1`) as Promise<any[]>,
    id === OWNER_ID ? Promise.resolve([]) : supabaseRequest(`marketplace_staff_roles?telegram_id=eq.${id}&select=role&limit=1`) as Promise<Array<{role:string}>>,
    supabaseRequest(`marketplace_shops?owner_telegram_id=eq.${id}&select=id,name,description,logo_url,cover_url,created_at,owner_telegram_id,hidden,theme_key,listing_theme_key,logo_text_color,background_url&limit=1`) as Promise<any[]>,
    supabaseRequest(`marketplace_bans?telegram_id=eq.${id}&active=eq.true&select=id,reason,permanent,expires_at,created_at&order=created_at.desc&limit=5`) as Promise<any[]>,
  ]);
  const profile = users?.[0];
  const shop = shops?.[0] ?? null;
  const ban = bans?.find(item=>item.permanent||(item.expires_at&&new Date(item.expires_at).getTime()>Date.now())) ?? null;
  const storedRole = roles?.[0]?.role || "Участник";
  const role = id === OWNER_ID ? "Владелец" : storedRole === "Участник" && shop ? "Магазин" : storedRole;
  const user: TelegramUser = profile ? {
    id, username:profile.username||signed.username, first_name:profile.first_name||signed.first_name,
    last_name:profile.last_name||undefined, photo_url:profile.photo_url||undefined
  } : {...signed, photo_url:undefined};
  // Only create/complete registration once. A regular read does not write to PostgreSQL.
  if (!profile?.miniapp_started_at && (!ban || id === OWNER_ID)) {
    const now=new Date().toISOString();
    if(profile){
      await supabaseRequest(`marketplace_users?telegram_id=eq.${id}&miniapp_started_at=is.null`,{
        method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({miniapp_started_at:now,updated_at:now})
      });
    }else{
      const inserted=await supabaseRequest("marketplace_users?on_conflict=telegram_id",{
        method:"POST",headers:{Prefer:"resolution=ignore-duplicates,return=representation"},
        body:JSON.stringify({telegram_id:id,username:user.username??null,first_name:user.first_name??null,last_name:user.last_name??null,miniapp_started_at:now,updated_at:now})
      }) as any[];
      // A bot start/new browser can create the same account concurrently. Preserve its data.
      if(!inserted?.length)await supabaseRequest(`marketplace_users?telegram_id=eq.${id}&miniapp_started_at=is.null`,{
        method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({miniapp_started_at:now,updated_at:now})
      });
    }
  }
  return {
    user, role, isOwner:id===OWNER_ID, shop, ban,
    verified:id===OWNER_ID||!!profile?.verified,
    profileDescription:profile?.profile_description||"",
    profileSettings:{
      personalBackgroundUrl:profile?.profile_personal_background_url||"",
      updatedAt:profile?.profile_updated_at,
      coverUrl:profile?.profile_cover_url||"",
      backgroundUrl:profile?.profile_background_url||"",
      textColor:profile?.profile_text_color||"#ffffff",
      themeKey:profile?.profile_theme_key||"banner-purple",
    },
  };
}

// One shared authorization snapshot for concurrent requests; banned access is checked per caller.
const sessions=new Map<string,{until:number;value:Promise<Awaited<ReturnType<typeof loadVerifiedSession>>>}>();
function sharedSession(initData:string){
  const now=Date.now(),found=sessions.get(initData);
  if(found&&found.until>now)return found.value;
  if(sessions.size>=200)sessions.clear();
  const value=loadVerifiedSession(initData).catch(error=>{
    if(sessions.get(initData)?.value===value)sessions.delete(initData);
    throw error;
  });
  sessions.set(initData,{until:now+3000,value});
  return value;
}
export async function getVerifiedSession(initData:string,options:{allowBanned?:boolean}={}){
  const session=await sharedSession(initData);
  if(session.ban&&!session.isOwner&&!options.allowBanned)throw new Error("Account is banned");
  return session;
}

export function invalidateVerifiedSession(initData:string){sessions.delete(initData);}
