import { waitUntil } from "@vercel/functions";
import { NextRequest, NextResponse } from "next/server";
import { getVerifiedSession, supabaseRequest } from "../../../../lib/telegram-auth";
import { syncTelegramIdentity } from "../../../../lib/telegram-identity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function loadSessionData(initData:string) {
  const session=await getVerifiedSession(initData,{allowBanned:true});
  const id=session.user.id;
  if(!session.ban||session.isOwner) waitUntil(syncTelegramIdentity(session.user).catch(()=>undefined));
  const loadCount=async(viewQuery:string,fallbackQuery:string)=>{
    try {
      const rows=await supabaseRequest(viewQuery) as any[];
      return Number(rows?.[0]?.subscriber_count)||0;
    }catch{
      const rows=await supabaseRequest(fallbackQuery).catch(()=>[]) as any[];
      return rows?.length||0;
    }
  };
  const [{profileSubscriptions,shopSubscriptions},counts,profileSubscriberCount,deletedShopSubscriptions,shopSubscriberCount]=await Promise.all([
    Promise.all([
      supabaseRequest(`marketplace_profile_subscriptions?subscriber_telegram_id=eq.${id}&select=target_telegram_id`) as Promise<any[]>,
      supabaseRequest(`marketplace_shop_subscriptions?telegram_id=eq.${id}&select=shop_id`).catch(()=>[]) as Promise<any[]>,
    ]).then(async ([subscriptions,shops])=>{
      const ids=Array.from(new Set((subscriptions||[]).map(row=>String(row.target_telegram_id))));
      const profiles=ids.length?await supabaseRequest(`marketplace_users?telegram_id=in.(${ids.join(",")})&select=telegram_id,username,first_name,last_name,photo_url,verified`) as any[]:[];
      return {profileSubscriptions:profiles,shopSubscriptions:(shops||[]).map(row=>String(row.shop_id))};
    }),
    supabaseRequest("rpc/marketplace_session_counts",{method:"POST",body:JSON.stringify({p_user:id,p_staff:["Владелец","Заместитель владельца","Администратор"].includes(session.role)})}) as Promise<Record<string,unknown>>,
    loadCount(`marketplace_profile_subscription_counts?target_telegram_id=eq.${id}&select=subscriber_count&limit=1`,`marketplace_profile_subscriptions?target_telegram_id=eq.${id}&select=subscriber_telegram_id&limit=10000`),
    supabaseRequest(`marketplace_deleted_shop_subscriptions?telegram_id=eq.${id}&select=shop_id,shop_name,deleted_at&order=deleted_at.desc&limit=1000`).catch(()=>[]),
    session.shop?.id ? loadCount(`marketplace_shop_subscription_counts?shop_id=eq.${session.shop.id}&select=subscriber_count&limit=1`,`marketplace_shop_subscriptions?shop_id=eq.${session.shop.id}&select=telegram_id&limit=10000`) : Promise.resolve(0),
  ]);
  return {...session,...counts,shop:session.shop?{...session.shop,subscriber_count:shopSubscriberCount}:null,profileSubscriberCount,deletedShopSubscriptions,profileSubscriptions,shopSubscriptions};
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const initData = typeof body?.initData === "string" ? body.initData : "";
    return NextResponse.json(await loadSessionData(initData),{headers:{"Cache-Control":"no-store"}});
  }catch(error){
    const message=error instanceof Error?error.message:"Unauthorized";
    const missingConfig=message.includes("not configured")||message.includes("must be configured");
    return NextResponse.json({error:missingConfig?"Серверная авторизация не настроена.":"Не удалось подтвердить сессию Telegram."},{status:missingConfig?503:401,headers:{"Cache-Control":"no-store"}});
  }
}
