import { waitUntil } from "@vercel/functions";
import { NextRequest, NextResponse } from "next/server";
import { telegramMiniAppLink } from "../../../../lib/telegram-links";
import { getVerifiedSession, sendTelegramPost, supabaseRequest } from "../../../../lib/telegram-auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest) {
  try {
    const body=await request.json();
    const session=await getVerifiedSession(String(body?.initData||""));
    const title=String(body?.title||"").trim().slice(0,180);
    const category=String(body?.category||"").slice(0,80);
    const subcategory=String(body?.subcategory||"").slice(0,80);
    const description=String(body?.description||"").trim().slice(0,4000);
    const price=Math.max(0,Number(body?.price)||0);
    const requestedListingId=String(body?.listingId||"");
    const publishRequestId=String(body?.publishRequestId||"");
    const listingType=["Покупка","Продажа","Обмен"].includes(body?.listingType)?body.listingType:"Продажа";
    const listingGroup=body?.listingGroup==="магазина"?"магазина":"частное";
    const photoUrls=Array.isArray(body?.photoUrls)?body.photoUrls.filter((x:any)=>typeof x==="string"&&/^https:\/\//i.test(x)).slice(0,3):[];
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(publishRequestId)) return NextResponse.json({error:"Откройте форму публикации заново, чтобы отправить объявление без дублей."},{status:400});
    if(!/^\d{10,16}$/.test(requestedListingId)||!Number.isSafeInteger(Number(requestedListingId))) return NextResponse.json({error:"Не удалось подготовить объявление. Повторите попытку."},{status:400});
    if(body?.listingGroup==="оба")return NextResponse.json({error:"Выберите одно место публикации: личный профиль или магазин."},{status:400});
    if(!category)return NextResponse.json({error:"Выберите категорию."},{status:400});
    if(!title)return NextResponse.json({error:"Напишите название."},{status:400});
    if(!description)return NextResponse.json({error:"Напишите описание."},{status:400});
    if(!photoUrls.length)return NextResponse.json({error:"Добавьте хотя бы одну фотографию."},{status:400});
    const username=String(session.user.username||"");
    let shopId:string|null=null;
    if(listingGroup==="магазина") {
      if(!session.shop?.id||Number(session.shop.owner_telegram_id)!==session.user.id) return NextResponse.json({error:"Для публикации в магазине нужна роль подтверждённого владельца."},{status:403});
      shopId=String(session.shop.id);
    }
    const row={listing_id:requestedListingId,publish_request_id:publishRequestId,seller_telegram_id:session.user.id,seller_username:username,shop_id:shopId,title,category,subcategory,price,description,photo_urls:photoUrls,listing_type:listingType,listing_group:listingGroup,hidden:false};
    const inserted = await supabaseRequest("marketplace_listings?on_conflict=seller_telegram_id,publish_request_id&select=listing_id",{
      method:"POST",headers:{Prefer:"resolution=ignore-duplicates,return=representation"},body:JSON.stringify(row)
    }) as Array<{listing_id:string}>;
    const headers={"Cache-Control":"no-store"};
    const listingId=inserted?.[0]?.listing_id;
    if(!listingId){
      const existing=await supabaseRequest(`marketplace_listings?seller_telegram_id=eq.${session.user.id}&publish_request_id=eq.${publishRequestId}&select=listing_id&limit=1`) as Array<{listing_id:string}>;
      if(!existing?.[0]?.listing_id) return NextResponse.json({error:"Не удалось проверить результат публикации. Повторите попытку."},{status:503,headers});
      return NextResponse.json({ok:true,listingId:String(existing[0].listing_id),replayed:true},{headers});
    }
    if(!shopId || !session.shop?.hidden) {
      waitUntil(notifySubscribers({shopId,sellerId:session.user.id,username,title,price,listingId:String(listingId)}).catch(error=>{
        console.warn("Listing notification delivery failed",error instanceof Error ? error.name : "UnknownError");
      }));
    }
    return NextResponse.json({ok:true,listingId:String(listingId),replayed:false},{headers});
  } catch(error) {
    const message=error instanceof Error?error.message:"Request failed";
    const banned=message.includes("Account is banned");
    return NextResponse.json({error:banned?"Аккаунт заблокирован.":message.includes("not configured")?"Серверная база не подключена.":"Не удалось опубликовать объявление на сервере."},{status:banned?403:message.includes("not configured")?503:400});
  }
}

async function notifySubscribers({shopId,sellerId,username,title,price,listingId}:{shopId:string|null;sellerId:number;username:string;title:string;price:number;listingId:string}) {
  const subscribers = shopId
    ? await supabaseRequest(`marketplace_shop_subscriptions?shop_id=eq.${encodeURIComponent(shopId)}&select=telegram_id`) as Array<{telegram_id:number}>
    : await supabaseRequest(`marketplace_profile_subscriptions?target_telegram_id=eq.${sellerId}&select=subscriber_telegram_id`) as Array<{subscriber_telegram_id:number}>;
  const ids=new Set((subscribers||[]).map(row=>Number("telegram_id" in row?row.telegram_id:row.subscriber_telegram_id)).filter(id=>Number.isSafeInteger(id)&&id>0&&id!==sellerId));
  if(!ids.size) return;
  const deepLink=telegramMiniAppLink("ad",listingId);
  const message=`Новая публикация${shopId?" в магазине":" от пользователя"}${username?` @${username}`:""}: «${title}».${price?` Цена: ${price.toLocaleString("ru-RU")} ₽`:""}${deepLink?`\n${deepLink}`:""}`;
  const targets=Array.from(ids);
  for(let i=0;i<targets.length;i+=20){
    const batch=targets.slice(i,i+20);
    const records=batch.map(id=>({telegram_id:id,title:"Новая публикация по подписке",message,read:false,action_url:deepLink||null}));
    await Promise.all([
      supabaseRequest("marketplace_notifications",{method:"POST",headers:{Prefer:"return=minimal"},body:JSON.stringify(records)}).catch(()=>null),
      ...batch.map(id=>sendTelegramPost(id,message,listingId).catch(()=>false)),
    ]);
  }
}
