const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ts = require('typescript');
const base = path.resolve(__dirname,'..');
const links = { APP_URL:'https://market-ptz.vercel.app',BOT_USERNAME:'baraxolka_ptzbot',GROUP_URL:'https://t.me/marketplace_Support_info',miniAppWebUrl:(kind='page',id='home')=>`https://market-ptz.vercel.app/?${kind}=${id}`,telegramMiniAppLink:(kind='page',id='home')=>`https://t.me/baraxolka_ptzbot?startapp=${kind}_${id}`,telegramNotificationLink:value=>value };
const guideModule={exports:{}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(base,'lib/bot-guides.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{module:guideModule,exports:guideModule.exports});
function load(file,{role='Владелец',userId=998579758,db=async()=>[],fetch=async()=>new Response(JSON.stringify({ok:true,result:{}})),send=async()=>true,sendPost=async()=>true,identity=async()=>undefined,defer=()=>{},session,env={},cleanup=async()=>({processed:0,deleted:0})}={}){
 const code=ts.transpileModule(fs.readFileSync(path.join(base,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 const module={exports:{}};
 const auth={invalidateVerifiedSession:()=>{},getVerifiedSession:async()=>session||{user:{id:userId,username:'test_moderator',first_name:'Test'},role,isOwner:userId===998579758,shop:null},supabaseRequest:db,publicStorageUrl:path=>(env.LOCAL_STORAGE_PUBLIC_BASE||"https://fixture.supabase.co/storage/v1/object/public")+"/"+path.split("/").map(encodeURIComponent).join("/"),supabaseConfig:()=>({url:"https://fixture.supabase.co",key:"fixture"}),sendTelegramMessage:send,sendTelegramPost:sendPost};
 vm.runInNewContext(code,{exports:module.exports,module,require:name=>name==='@vercel/functions'?{waitUntil:defer}:name==='node:crypto'?require(name):name==='next/server'?{NextResponse:{json:(data,init={})=>new Response(JSON.stringify(data),{status:init.status||200,headers:init.headers})}}:name.includes('listing-photo-cleanup')?{cleanupDeletedListingPhotos:cleanup}:name.includes('telegram-links')?links:name.includes('bot-guides')?guideModule.exports:name.includes('telegram-identity')?{refreshTelegramIdentity:async user=>user,syncTelegramIdentity:identity}:name.includes('bot-publishing')?{handleBotPublishing:async()=>false}:auth,URL,URLSearchParams,Response,Buffer,AbortSignal,fetch,console,process:{env:{TELEGRAM_BOT_TOKEN:'test-fixture',TELEGRAM_WEBHOOK_SECRET:'test-secret',...env}}});
 return module.exports;
}
const post=(body)=>({json:async()=>body,headers:{get:()=> 'test-secret'}});
const get=(query='')=>({headers:{get:()=>null},nextUrl:{searchParams:new URLSearchParams(query)}});
test('reviewed listings persist who reviewed them and remain in the queue',async()=>{
 let mark;const api=load('app/api/admin/manage/route.ts',{role:'Модератор',userId:123456789,db:async(url,init)=>{if(url.startsWith('marketplace_listing_moderation?on_conflict')){mark=JSON.parse(init.body);return [mark]}return []}});
 const result=await api.POST(post({initData:'signed-fixture',action:'mark_listing_reviewed',payload:{listingId:'1234567890000'}}));assert.equal(result.status,200);assert.equal(mark.admin_queue_hidden,false);assert.equal(mark.reviewed_by,123456789);assert.equal(mark.reviewed_username,'test_moderator');assert.ok(mark.reviewed_at);
});
test('trainees cannot mark listings or mutate reviews',async()=>{
 const api=load('app/api/admin/manage/route.ts',{role:'Стажёр',userId:123});
 assert.equal((await api.POST(post({action:'mark_listing_reviewed',payload:{listingId:'123'}}))).status,403);
 assert.equal((await api.POST(post({action:'review_decision',payload:{id:'r',decision:'approve'}}))).status,403);
});
test('moderators can load pending reviews with author and target data',async()=>{
 const api=load('app/api/admin/manage/route.ts',{role:'Модератор',userId:123,db:async url=>url.startsWith('marketplace_reviews?')?[{id:'r1',author_telegram_id:111,target_type:'profile',target_telegram_id:222,stars:4,status:'pending',description:'review'}]:url.startsWith('marketplace_users?')?[{telegram_id:111,username:'author'},{telegram_id:222,username:'seller'}]:[]});
 const response=await api.POST(post({action:'list_reviews'}));const data=await response.json();assert.equal(response.status,200);assert.equal(data.result[0].author,'@author');assert.equal(data.result[0].seller,'@seller');assert.equal(data.result[0].status,'pending');
});
test('approved-only public reviews and fixed platform-owner rating',async()=>{
 const queries=[];const api=load('app/api/marketplace/reviews/route.ts',{db:async url=>{queries.push(url);return []}});
 const result=await api.GET(get('type=profile&target=123456789'));assert.equal(result.status,200);assert.ok(queries.some(q=>q.includes('status=eq.approved')));assert.ok(queries.every(q=>!q.includes('status=in.')));
 const owner=await (await api.GET(get('type=profile&target=998579758'))).json();assert.equal(owner.rating,5);assert.equal(owner.canReview,false);
 const blocked=await api.POST(post({targetType:'profile',targetTelegramId:998579758,stars:1,description:'test'}));assert.equal(blocked.status,403);
});
test('hidden reviews cannot be opened through a direct detail link',async()=>{
 const api=load('app/api/marketplace/reviews/route.ts',{db:async()=>[{id:'r',status:'hidden',description:'hidden content'}]});
 const response=await api.GET(get('review=r'));assert.equal(response.status,404);assert.ok(!(await response.text()).includes('hidden content'));
});
test('claiming a report is atomic and conflicts when someone else claimed it',async()=>{
 let query;const api=load('app/api/admin/manage/route.ts',{role:'Модератор',userId:123,db:async url=>{query=url;return []}});
 const response=await api.POST(post({action:'claim_report',payload:{reportId:'report-id'}}));assert.equal(response.status,409);assert.ok(query.includes('reviewer_telegram_id=is.null'));
});
test('FAQ visibility is filtered server-side, not just hidden in the UI',async()=>{
 const db=async url=>url.startsWith('marketplace_faq_entries?')?[{id:'public',visible_roles:['all']},{id:'secret',answer:'owner-only',visible_roles:['Владелец']},{id:'member',visible_roles:['Участник']}]:[];
 const data=await (await load('app/api/marketplace/config/route.ts',{db}).GET(get())).json();assert.deepEqual(data.faq.map(x=>x.id),['public']);assert.equal(data.faqAdmin.length,0);assert.ok(!JSON.stringify(data).includes('owner-only'));
});
test('shop ownership transfer uses one transactional RPC and is owner-only',async()=>{
 let rpc;const db=async(url,init)=>{if(url.startsWith('marketplace_shops?owner_telegram_id'))return [];if(url.startsWith('marketplace_shops?id='))return [{id:'s1',owner_telegram_id:111}];if(url.startsWith('rpc/')){rpc={url,body:JSON.parse(init.body)};return [{id:'s1'}]}return []};
 const payload={id:'s1',name:'New name',description:'Description',ownerTelegramId:222,logoUrl:null};
 const response=await load('app/api/admin/manage/route.ts',{db}).POST(post({action:'edit_shop',payload}));assert.equal(response.status,200);assert.equal(rpc.url,'rpc/marketplace_transfer_shop');assert.equal(rpc.body.p_owner_id,222);
 assert.equal((await load('app/api/admin/manage/route.ts',{role:'Администратор',userId:333,db}).POST(post({action:'edit_shop',payload}))).status,403);
});
test('bot callback uses clicking user and store buttons open Telegram Web Apps',async()=>{
 const sent=[];const api=load('app/api/telegram/bot/route.ts',{db:async()=>[{id:'shop-id',name:'Store'}],fetch:async(url,init)=>{sent.push({url,body:JSON.parse(init.body)});return new Response(JSON.stringify({ok:true,result:{}}))}});
 const response=await api.POST(post({callback_query:{id:'cb',data:'shops',from:{id:123},message:{chat:{id:123},from:{id:999}}}}));assert.equal(response.status,200);
 const photo=sent.find(x=>x.url.endsWith('/sendPhoto'));assert.equal(photo.body.chat_id,123);assert.equal(photo.body.reply_markup.inline_keyboard[0][0].web_app.url,'https://market-ptz.vercel.app/?shop=shop-id');assert.ok(sent.some(x=>x.url.endsWith('/answerCallbackQuery')));
});
test('notification links work through the bot without a configured Mini App short name',()=>{
 const actual=load('lib/telegram-links.ts');
 assert.equal(actual.telegramMiniAppLink('ad','1234567890000'),'https://t.me/baraxolka_ptzbot?start=ad_1234567890000');
 assert.equal(actual.telegramNotificationLink('https://market-ptz.vercel.app/?shop=abc'),'https://t.me/baraxolka_ptzbot?start=shop_abc');
});
test('bot start links produce an inline Web App button for the intended listing',async()=>{
 const sent=[];const api=load('app/api/telegram/bot/route.ts',{db:async()=>[],fetch:async(url,init)=>{sent.push({url,body:JSON.parse(init.body)});return new Response(JSON.stringify({ok:true,result:{}}))}});
 const response=await api.POST(post({message:{from:{id:123,username:'fixture_user'},chat:{id:123},text:'/start ad_1234567890000'}}));assert.equal(response.status,200);
 const photo=sent.find(x=>x.url.endsWith('/sendPhoto'));assert.equal(photo.body.reply_markup.inline_keyboard[0][0].web_app.url,'https://market-ptz.vercel.app/?ad=1234567890000');
});


test('start repairs message-only webhooks without dropping pending updates or changing endpoint',async()=>{
 const calls=[];
 const api=load('app/api/telegram/bot/route.ts',{fetch:async(url,init)=>{
   const method=url.split('/').pop(),body=JSON.parse(init.body);calls.push({method,body});
   return new Response(JSON.stringify({ok:true,result:method==='getWebhookInfo'?{url:'https://market-ptz.vercel.app/api/telegram/bot',allowed_updates:['message'],max_connections:40}:{}}));
 }});
 assert.equal((await api.POST(post({message:{text:'/start',from:{id:123},chat:{id:123}}}))).status,200);
 const repair=calls.find(c=>c.method==='setWebhook');assert.ok(repair);
 assert.deepEqual(Array.from(repair.body.allowed_updates),['message','callback_query']);
 assert.equal(repair.body.url,'https://market-ptz.vercel.app/api/telegram/bot');
 assert.equal(repair.body.secret_token,'test-secret');assert.equal(repair.body.drop_pending_updates,undefined);
});

test('every inline menu callback answers the click and sends its section',async()=>{
 for(const data of ['shops','subscriptions','ref','stats','moderators','complaint','menu']){
   const calls=[];
   const api=load('app/api/telegram/bot/route.ts',{fetch:async(url,init)=>{calls.push({method:url.split('/').pop(),body:JSON.parse(init.body)});return new Response(JSON.stringify({ok:true,result:{}}));}});
   assert.equal((await api.POST(post({callback_query:{id:'click',data,from:{id:123},message:{chat:{id:123}}}}))).status,200);
   assert.ok(calls.some(c=>c.method==='answerCallbackQuery'),data);
   assert.ok(calls.some(c=>c.method==='sendPhoto'||c.method==='sendMessage'),data);
 }
});


test('analytics is owner-only and does not count its own reads as staff work',async()=>{
 for(const role of ['Участник','Магазин','Стажёр','Модератор','Администратор','Заместитель владельца']){const denied=load('app/api/admin/manage/route.ts',{role,userId:123});assert.equal((await denied.POST(post({action:'analytics',payload:{days:30}}))).status,403,role);}
 const queries=[];const api=load('app/api/admin/manage/route.ts',{db:async(url,init)=>{queries.push(url);assert.equal(JSON.parse(init.body).p_days,30);return {series:[],totals:{}};}});
 assert.equal((await api.POST(post({action:'analytics',payload:{days:30}}))).status,200);assert.deepEqual(queries,['rpc/marketplace_analytics']);
 assert.equal((await api.POST(post({action:'analytics',payload:{days:100000}}))).status,400);
});

test('broadcast stores uploaded photo and passes it to Telegram delivery',async()=>{
 const writes=[],sends=[];const image='https://fixture.supabase.co/storage/v1/object/public/marketplace-media/notifications/test.jpg';
 const api=load('app/api/admin/manage/route.ts',{db:async(url,init)=>{if(url.startsWith('marketplace_users?'))return [{telegram_id:123,bot_started_at:'2026-10-16'}];if(init?.body)writes.push({url,body:JSON.parse(init.body)});return [];},send:async(...args)=>{sends.push(args);return true;}});
 assert.equal((await api.POST(post({action:'broadcast',payload:{title:'News',message:'Hello',imageUrl:image}}))).status,200);
 assert.equal(writes.find(w=>w.url==='marketplace_notifications').body.image_url,image);assert.equal(sends[0][3],image);
 assert.equal((await api.POST(post({action:'broadcast',payload:{message:'Hello',imageUrl:'https://external.example/photo.jpg'}}))).status,400);
});

test('Telegram photo delivery preserves long notification text and Mini App button',async()=>{
 const calls=[],module={exports:{}};
 const code=ts.transpileModule(fs.readFileSync(path.join(base,'lib/telegram-auth.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,require:n=>n==='node:crypto'?require(n):n.includes('telegram-links')?links:{supabaseConfig:()=>({}),supabaseRequest:async()=>[]},URL,Buffer,process:{env:{TELEGRAM_BOT_TOKEN:'fixture-token'}},fetch:async(url,init)=>{calls.push({url,body:JSON.parse(init.body)});return new Response(JSON.stringify({ok:true}));}});
 const text='Д'.repeat(1400),photo='https://fixture.supabase.co/image.jpg';
 assert.equal(await module.exports.sendTelegramMessage(123,text,[[{text:'Open',url:links.APP_URL+'/?page=profile'}]],photo),true);
 assert.ok(calls[0].url.endsWith('/sendPhoto'));assert.equal(calls[0].body.photo,photo);assert.equal(calls[0].body.caption+calls[1].body.text,text);
 assert.equal(calls[0].body.reply_markup.inline_keyboard[0][0].web_app.url,links.APP_URL+'/?page=profile');
});


test('help and cooperation menus provide each guide with its own image and navigation',async()=>{
 for(const data of ['help',...Object.keys(guideModule.exports.helpGuides).map(k=>'help_'+k),'cooperation',...Object.keys(guideModule.exports.cooperationGuides).map(k=>'coop_'+k)]){
   const calls=[];const api=load('app/api/telegram/bot/route.ts',{fetch:async(url,init)=>{calls.push({method:url.split('/').pop(),body:JSON.parse(init.body)});return new Response(JSON.stringify({ok:true,result:{}}));}});
   await api.POST(post({callback_query:{id:'guide',data,from:{id:123},message:{chat:{id:123,type:'private'}}}}));
   const card=calls.find(c=>c.method==='sendPhoto');assert.ok(card,data);assert.equal(new URL(card.body.photo).searchParams.get('kind'),data);
   const buttons=card.body.reply_markup.inline_keyboard.flat();
   if(data.startsWith('coop_'))assert.ok(buttons.some(b=>b.callback_data==='contact_'+data.slice(5)),data);
   if(data.startsWith('help_'))assert.ok(buttons.some(b=>b.web_app?.url.endsWith('page=faq')),data);
 }
});

test('cooperation contact relays selected topic and sender only to the owner',async()=>{
 const sends=[],writes=[];const api=load('app/api/telegram/bot/route.ts',{db:async(url,init)=>{
   if(url.includes('select=bot_pending_action'))return [{bot_pending_action:'cooperation_shop'}];
   if(init?.body)writes.push({url,body:JSON.parse(init.body)});
   if(url.startsWith('marketplace_contact_requests?on_conflict'))return [{telegram_update_id:12345}];
   return [];
 },send:async(...args)=>{sends.push(args);return true;}});
 await api.POST(post({update_id:12345,message:{text:'Хочу открыть магазин',from:{id:123,username:'demo',first_name:'Demo'},chat:{id:123,type:'private'}}}));
 assert.equal(sends.length,1);assert.equal(sends[0][0],998579758);assert.match(sends[0][1],/Открыть магазин/);assert.match(sends[0][1],/@demo/);assert.match(sends[0][1],/Telegram ID: 123/);
 assert.ok(writes.some(w=>w.body.status==='sent'));assert.ok(writes.some(w=>w.body.bot_pending_action===null));
});

test('failed delivery keeps contact draft and never claims success; duplicate update is not resent',async()=>{
 for(const duplicate of [false,true]){
  const writes=[],messages=[];let relays=0;
  const api=load('app/api/telegram/bot/route.ts',{db:async(url,init)=>{if(url.includes('select=bot_pending_action'))return [{bot_pending_action:'cooperation_team'}];if(init?.body)writes.push(JSON.parse(init.body));if(url.startsWith('marketplace_contact_requests?on_conflict'))return duplicate?[]:[{}];return [];},send:async()=>{relays++;return false;},fetch:async(url,init)=>{messages.push(JSON.parse(init.body));return new Response(JSON.stringify({ok:true,result:{}}));}});
  await api.POST(post({update_id:12346,message:{text:'Хочу помочь',from:{id:123},chat:{id:123,type:'private'}}}));
  assert.equal(relays,duplicate?0:1);assert.ok(!writes.some(w=>w.bot_pending_action===null));assert.ok(!messages.some(m=>(m.caption||m.text||'').includes('Сообщение передано владельцу')));
 }
});

test('cancel and menu navigation clear cooperation drafts without relaying a message',async()=>{
 for(const text of ['/cancel','/help','/cooperation']){
  const writes=[];let relays=0;const api=load('app/api/telegram/bot/route.ts',{db:async(url,init)=>{if(init?.body)writes.push(JSON.parse(init.body));return [];},send:async()=>{relays++;return true;}});
  await api.POST(post({message:{text,from:{id:123},chat:{id:123,type:'private'}}}));assert.equal(relays,0);assert.ok(writes.some(w=>w.bot_pending_action===null),text);
 }
});


test('public reviews never expose private dispute evidence',async()=>{
 const api=load('app/api/marketplace/reviews/route.ts',{db:async url=>url.startsWith('marketplace_reviews?')?[{id:'r',stars:4,status:'approved',target_telegram_id:222,dispute_state:'pending',dispute_text:'PRIVATE',dispute_materials:['https://private/photo']}]:url.startsWith('rpc/')?{rating:4,count:1}:[]});
 const data=await(await api.GET(get('type=profile&target=222'))).json();assert.equal(data.rating,4);assert.equal(data.count,1);assert.ok(!JSON.stringify(data).includes('PRIVATE'));assert.ok(!JSON.stringify(data).includes('private/photo'));assert.equal(data.reviews[0].can_dispute,false);
});
test('pending review sends no recipient bot notification',async()=>{
 let messages=0;const api=load('app/api/marketplace/reviews/route.ts',{userId:111,send:async()=>{messages++;},db:async()=>[{id:'r',status:'pending'}]});
 assert.equal((await api.POST(post({targetType:'profile',targetTelegramId:222,stars:4,description:'Good'}))).status,201);assert.equal(messages,0);
});
test('review dispute uses atomic recipient-checked RPC and limits photos',async()=>{
 let called;const api=load('app/api/marketplace/reviews/dispute/route.ts',{userId:222,db:async(url,init)=>{if(url.startsWith('rpc/'))called={url,body:JSON.parse(init.body)};return {};}});
 assert.equal((await api.POST(post({reviewId:'r',reason:'Reason',materials:Array(4).fill('https://photo')}))).status,400);
 assert.equal((await api.POST(post({reviewId:'r',reason:'Reason',materials:['https://photo']}))).status,200);assert.equal(called.url,'rpc/marketplace_dispute_review');assert.equal(called.body.p_user,222);
});
test('appeals cannot attach another user restriction or omit evidence',async()=>{
 const api=load('app/api/marketplace/appeal/route.ts',{userId:222,db:async()=>[]});
 assert.equal((await api.POST(post({reportId:'foreign',description:'Reason',materials:['https://photo']}))).status,404);
 const banned=load('app/api/marketplace/appeal/route.ts',{session:{user:{id:222},ban:{id:'ban',reason:'Reason'}},db:async()=>[]});
 assert.equal((await banned.POST(post({description:'Reason',materials:[]}))).status,400);
});
test('deputy owner sees all role-specific FAQ entries',async()=>{
 const api=load('app/api/marketplace/config/route.ts',{role:'Заместитель владельца',userId:222,db:async url=>url.startsWith('marketplace_faq_entries?')?[{id:'mod',visible_roles:['Модератор']},{id:'owner',visible_roles:['Владелец']}]:[]});
 const request=get();request.headers.get=()=> 'signed';const data=await(await api.GET(request)).json();assert.equal(data.faq.length,2);
});

test('profile saves replace account appearance with the latest submitted settings',async()=>{
 let row={};const api=load('app/api/marketplace/profile/route.ts',{userId:222,db:async(url,init)=>{row={...row,...JSON.parse(init.body)};return [row];}});
 for(const color of ['banner-blue','banner-pink']){const r=await api.POST(post({initData:'signed',themeKey:color,personalBackgroundUrl:'https://example.com/'+color,coverUrl:'https://example.com/cover',description:color}));assert.equal(r.status,200);}
 assert.equal(row.profile_theme_key,'banner-pink');assert.equal(row.profile_personal_background_url,'https://example.com/banner-pink');assert.equal(row.profile_description,'banner-pink');assert.ok(row.profile_updated_at);
});


test('seller analytics denies members moderators and administrators before any lookup',async()=>{
 for(const role of ['Участник','Модератор','Администратор']){let reads=0;const api=load('app/api/admin/seller-analytics/route.ts',{role,userId:12345,db:async()=>{reads++;return []}});assert.equal((await api.GET(get('q=nukm0'))).status,403);assert.equal(reads,0);}
});
test('owner and deputy can search by username or ID and read bounded seller analytics',async()=>{
 for(const role of ['Владелец','Заместитель владельца']){let rpc;const api=load('app/api/admin/seller-analytics/route.ts',{role,userId:role==='Владелец'?998579758:12345,db:async(url,init)=>{if(url.startsWith('rpc/')){rpc=JSON.parse(init.body);return {views:3,series:[],listings:[]}}return [{telegram_id:22222,username:'test_seller'}];}});assert.equal((await api.GET(get('q=%40test_seller'))).status,200);assert.equal((await api.GET(get('q=22222'))).status,200);const response=await api.GET(get('target=22222&days=30'));assert.equal(response.status,200);assert.equal(rpc.p_target,22222);assert.equal(rpc.p_days,30);assert.equal((await api.GET(get('target=22222&days=999'))).status,400);}
});
test('interaction and availability derive actor from signed session',async()=>{
 let payload;const db=async(url,init)=>{payload=JSON.parse(init.body);return true;};const interaction=load('app/api/marketplace/interaction/route.ts',{userId:12345,db});assert.equal((await interaction.POST(post({initData:'signed',listingId:'1234567890000',kind:'contact',actorId:99999}))).status,200);assert.equal(payload.p_actor,12345);const availability=load('app/api/marketplace/availability/route.ts',{userId:12345,db});assert.equal((await availability.POST(post({initData:'signed',listingId:'1234567890000',active:false,telegramId:99999}))).status,200);assert.equal(payload.p_user,12345);assert.equal(payload.p_active,false);
});
test('reminder endpoint requires scheduler secret and never claims work for invalid credentials',async()=>{
 let claims=0;const api=load('app/api/internal/listing-reminders/route.ts',{db:async url=>{if(url.includes('claim'))claims++;return false;}});assert.equal((await api.POST({headers:{get:()=>null}})).status,403);assert.equal((await api.POST({headers:{get:()=> 'wrong'}})).status,403);assert.equal(claims,0);
});
test('publishing wizard translates compact category callbacks and four-photo errors',async()=>{
 let sent=[],step;const id='11111111-1111-1111-1111-111111111111';const helper=load('lib/bot-publishing.ts',{db:async(url,init)=>{if(url==='rpc/marketplace_bot_step'){step=JSON.parse(init.body);return {id,stage:'photos',data:{photos:[]},warning:'Получено больше 3 фото. Отправьте заново до 3 фотографий.'}}return [];}});const call=async(method,body)=>sent.push({method,body});await helper.handleBotPublishing({update:{update_id:90},user:{id:12345},message:{chat:{id:12345,type:'private'}},callback:{data:'pub:'+id+':cat:1'},call});assert.equal(step.p_action,'answer');assert.equal(step.p_value,'Техника');assert.ok(sent[0].body.text.includes('больше 3 фото'));assert.ok(sent[0].body.reply_markup.inline_keyboard.some(row=>row.some(b=>b.text==='Фото загружены')));
});
test('stale confirmation never uploads photos or creates duplicate listing',async()=>{
 let uploads=0;const helper=load('lib/bot-publishing.ts',{db:async()=>[],fetch:async()=>{uploads++;throw Error('Unexpected upload')}});const sent=[];await helper.handleBotPublishing({update:{update_id:91},user:{id:12345},message:{chat:{id:12345,type:'private'}},callback:{data:'pub:11111111-1111-1111-1111-111111111111:confirm:5'},call:async(method,body)=>sent.push(body)});assert.equal(uploads,0);assert.ok(sent[0].text.includes('уже опубликован'));
});

test('reminder sends inline confirmation and Telegram Mini App button; failed sends remain retryable',async()=>{
 for(const delivered of [true,false]){const sent=[],patches=[];const api=load('app/api/internal/listing-reminders/route.ts',{db:async(url,init)=>{if(url.includes('reminder_auth'))return true;if(url.includes('claim_reminders'))return [{listing_id:'1234567890000',seller_telegram_id:12345,title:'Item',price:20,last_confirmed_at:'2026-10-01T00:00:00Z'}];if(init?.method==='PATCH')patches.push(JSON.parse(init.body));return [];},fetch:async(url,init)=>{sent.push(JSON.parse(init.body));return new Response(JSON.stringify({ok:delivered}));}});const response=await api.POST({headers:{get:()=> 'fixture-secret'}});assert.equal(response.status,200);assert.equal((await response.json()).sent,delivered?1:0);assert.equal(patches.length,delivered?1:0);const buttons=sent[0].reply_markup.inline_keyboard.flat();assert.ok(buttons.some(b=>b.callback_data==='rem:keep:1234567890000'));assert.ok(buttons.some(b=>b.callback_data==='rem:stop:1234567890000'));assert.equal(buttons.find(b=>b.web_app).web_app.url,'https://market-ptz.vercel.app/?ad=1234567890000');}
});
test('bot publication copies Telegram photos into storage and confirms exact listing in Mini App',async()=>{
 const id='11111111-1111-1111-1111-111111111111';let published,uploads=0;const sent=[];const helper=load('lib/bot-publishing.ts',{db:async(url,init)=>{if(url.includes('marketplace_bot_drafts?'))return [{id,revision:5,stage:'review',data:{photos:['file1']}}];if(url==='rpc/marketplace_bot_publish'){published=JSON.parse(init.body);return {listing_id:'1234567890000',seller_telegram_id:12345,title:'Item',price:20};}return [];},fetch:async url=>{if(url.includes('/file/bot'))return new Response(new Uint8Array([255,216,255,217]));uploads++;return new Response('{}');}});await helper.handleBotPublishing({update:{update_id:92},user:{id:12345},message:{chat:{id:12345,type:'private'}},callback:{data:'pub:'+id+':confirm:5'},call:async(method,body)=>{if(method==='getFile')return {file_path:'photos/file.jpg',file_size:4};sent.push(body);return {};}});assert.equal(uploads,1);assert.equal(published.p_user,12345);assert.equal(published.p_photos.length,1);assert.ok(published.p_photos[0].startsWith('https://fixture.supabase.co/storage/v1/object/public/'));assert.equal(sent[0].reply_markup.inline_keyboard[0][0].web_app.url,'https://market-ptz.vercel.app/?ad=1234567890000');assert.ok(sent[0].text.includes('опубликовано'));
});

test('profile black text is retained for monochrome and crimson themes',async()=>{
 for(const themeKey of ['banner-black','banner-crimson']){let patch;const api=load('app/api/marketplace/profile/route.ts',{userId:12345,role:'Участник',db:async(url,init)=>{patch=JSON.parse(init.body);return [patch];}});const result=await api.POST(post({initData:'signed',themeKey,textColor:'#000000',description:'Profile'}));assert.equal(result.status,200);assert.equal(patch.profile_text_color,'#000000');assert.equal(patch.profile_theme_key,themeKey);}
});
test('public account lookup supports usernames and IDs without requesting private verification fields',async()=>{
 let query;const api=load('app/api/marketplace/accounts/route.ts',{db:async url=>{query=url;return [{telegram_id:12345,username:'example_user'}];}});assert.equal((await api.GET(get('q=%40example_user'))).status,200);assert.ok(query.includes('username=ilike.'));assert.ok(!query.includes('phone'));assert.ok(!query.includes('verified_full_name'));assert.equal((await api.GET(get('q=12345'))).status,200);assert.ok(query.includes('telegram_id=eq.12345'));assert.equal((await api.GET(get('q=x'))).status,400);assert.equal((await api.GET(get('q=%25%29%2Cor%3D'))).status,400);
});
test('Telegram identity refresh copies current avatar without exposing bot file URL and coalesces calls',async()=>{
 let calls=0,uploads=0;const api=load('lib/telegram-identity.ts',{fetch:async(url,init)=>{calls++;let result;
 if(url.endsWith('/getChat'))result={id:12345,first_name:'Current name',username:'current_user'};
 else if(url.endsWith('/getUserProfilePhotos'))result={total_count:1,photos:[[{file_id:'photo-file',file_unique_id:'photo-unique'}]]};
 else if(url.endsWith('/getFile'))result={file_path:'photos/avatar.jpg',file_size:4};
 else if(url.includes('/file/bot'))return new Response(new Uint8Array([255,216,255,217]));
 else {uploads++;return new Response('{}');}
 return new Response(JSON.stringify({ok:true,result}));}});
 const user={id:12345,first_name:'Old name',photo_url:'https://old/avatar.jpg'};const current=await api.refreshTelegramIdentity(user);assert.equal(current.first_name,'Current name');assert.equal(current.username,'current_user');assert.equal(uploads,1);assert.ok(current.photo_url.includes('/telegram-avatars/12345/photo-unique.jpg'));assert.ok(!current.photo_url.includes('test-fixture'));const count=calls;await api.refreshTelegramIdentity(user);assert.equal(calls,count);
});
test('Telegram avatar removal is reflected; API outages preserve last valid avatar',async()=>{
 const removed=load('lib/telegram-identity.ts',{fetch:async url=>new Response(JSON.stringify({ok:true,result:url.endsWith('/getChat')?{id:12345,first_name:'Name'}:{total_count:0,photos:[]}}))});assert.equal((await removed.refreshTelegramIdentity({id:12345,photo_url:'https://old/avatar.jpg'})).photo_url,undefined);
 const unavailable=load('lib/telegram-identity.ts',{fetch:async()=>{throw Error('Offline')}});assert.equal((await unavailable.refreshTelegramIdentity({id:12345,photo_url:'https://valid/avatar.jpg'})).photo_url,'https://valid/avatar.jpg');
});

test('profile images save independently and support removal',async()=>{
 let patch;const api=load('app/api/marketplace/profile/route.ts',{db:async(url,init)=>{patch=JSON.parse(init.body);return [patch];}});
 const result=await api.POST(post({initData:'signed',personalBackgroundUrl:'https://example.com/app.jpg',backgroundUrl:'https://example.com/profile.jpg',coverUrl:'https://example.com/cover.jpg'}));
 assert.equal(result.status,200);assert.equal(patch.profile_personal_background_url,'https://example.com/app.jpg');assert.equal(patch.profile_background_url,'https://example.com/profile.jpg');assert.equal(patch.profile_cover_url,'https://example.com/cover.jpg');
 await api.POST(post({initData:'signed',personalBackgroundUrl:'https://example.com/app.jpg',backgroundUrl:'',coverUrl:'https://example.com/cover.jpg'}));assert.equal(patch.profile_background_url,null);assert.equal(patch.profile_personal_background_url,'https://example.com/app.jpg');assert.equal(patch.profile_cover_url,'https://example.com/cover.jpg');
});
test('public profile prefers its own background and falls back to application background',async()=>{
 for(const background of ['https://example.com/profile.jpg',null]){
 const api=load('app/api/marketplace/profile/route.ts',{db:async(url)=>url.startsWith('marketplace_users?')?[{telegram_id:12345,profile_personal_background_url:'https://example.com/app.jpg',profile_background_url:background,profile_cover_url:'https://example.com/cover.jpg'}]:[]});
 const result=await api.GET(get('target=12345'));assert.equal(result.status,200);const body=await result.json();assert.equal(body.profile.backgroundUrl,background||'https://example.com/app.jpg');assert.equal(body.profile.coverUrl,'https://example.com/cover.jpg');
 }
});

test('photo cleanup deletes only unreferenced listing files via Storage API',async()=>{
 const removed=[];let queueRemoved=0;
 const api=load('lib/listing-photo-cleanup.ts',{db:async(url,init)=>{
 if(url.startsWith('marketplace_listing_photo_cleanup?select'))return [{id:'one',photo_url:'https://fixture.supabase.co/storage/v1/object/public/marketplace-media/listings/one.jpg'},{id:'two',photo_url:'https://fixture.supabase.co/storage/v1/object/public/marketplace-media/bot-listings/two.jpg'}];
 if(url.startsWith('marketplace_listings?'))return [];
 if(init?.method==='DELETE')queueRemoved++;return [];
 },fetch:async(url,init)=>{removed.push(JSON.parse(init.body).prefixes[0]);assert.equal(init.method,'DELETE');assert.equal(url,'https://fixture.supabase.co/storage/v1/object/marketplace-media');return new Response('[]');}});
 const result=await api.cleanupDeletedListingPhotos();assert.equal(result.deleted,2);assert.equal(queueRemoved,2);assert.ok(removed.includes('listings/one.jpg'));assert.ok(removed.includes('bot-listings/two.jpg'));
});
test('photo cleanup retains shared photos and retries failed deletion',async()=>{
 for(const shared of [true,false]){let calls=0,ack=0;
 const api=load('lib/listing-photo-cleanup.ts',{db:async(url,init)=>{
 if(url.startsWith('marketplace_listing_photo_cleanup?select'))return [{id:'one',photo_url:'https://fixture.supabase.co/storage/v1/object/public/marketplace-media/listings/one.jpg'}];
 if(url.startsWith('marketplace_listings?'))return shared?[{listing_id:'other'}]:[];
 if(init?.method==='DELETE')ack++;return [];
 },fetch:async()=>{calls++;return new Response('{}',{status:503});}});
 await api.cleanupDeletedListingPhotos();assert.equal(calls,shared?0:1);assert.equal(ack,shared?1:0);
 }
});
test('photo cleanup rejects foreign hosts profile images and unsafe paths',()=>{
 const api=load('lib/listing-photo-cleanup.ts');const base='https://fixture.supabase.co';
 for(const value of ['https://evil.example/storage/v1/object/public/marketplace-media/listings/a.jpg',base+'/storage/v1/object/public/marketplace-media/profile-cover/a.jpg',base+'/storage/v1/object/public/marketplace-media/listings/a.jpg?x=1',base+'/storage/v1/object/public/marketplace-media/listings/%2e%2e%2fprofile-cover/a.jpg','not-a-url'])assert.equal(api.listingPhotoPath(value,base),null);
 assert.equal(api.listingPhotoPath(base+'/storage/v1/object/public/marketplace-media/listings/a.jpg',base),'listings/a.jpg');
});
test('authorized listing deletion drains cleanup queue; denied deletion does not',async()=>{
 let cleaned=0;const db=async(url,init)=>url.startsWith('marketplace_listings?')?[{listing_id:'1234567890000',title:'Fixture',seller_telegram_id:998579758,listing_group:'частное'}]:[];
 const api=load('app/api/admin/manage/route.ts',{db,cleanup:async()=>{cleaned++;}});
 assert.equal((await api.POST(post({action:'delete_own_listing',payload:{listingId:'1234567890000'}}))).status,200);assert.equal(cleaned,1);
 const denied=load('app/api/admin/manage/route.ts',{db,userId:12345,role:'Участник',cleanup:async()=>{cleaned++;}});
 assert.equal((await denied.POST(post({action:'delete_own_listing',payload:{listingId:'1234567890000'}}))).status,403);assert.equal(cleaned,1);
});

test('local backend settings take precedence while cloud settings remain available for rollback',()=>{
 const api=load('lib/supabase.ts',{env:{LOCAL_BACKEND_URL:'https://local.example',LOCAL_BACKEND_SERVICE_KEY:'local-secret',SUPABASE_URL:'https://cloud.example',SUPABASE_SERVICE_ROLE_KEY:'cloud-secret',LOCAL_STORAGE_PUBLIC_BASE:'https://market.example/api/local-media'}});
 assert.equal(api.supabaseConfig().url,'https://local.example');assert.equal(api.supabaseConfig().key,'local-secret');assert.equal(api.publicStorageUrl('marketplace-media/profile-cover/a b.jpg'),'https://market.example/api/local-media/marketplace-media/profile-cover/a%20b.jpg');
 const cloud=load('lib/supabase.ts',{env:{SUPABASE_URL:'https://cloud.example',SUPABASE_SERVICE_ROLE_KEY:'cloud-secret'}});assert.equal(cloud.supabaseConfig().url,'https://cloud.example');
});
test('media proxy authenticates upstream without exposing server credentials',async()=>{
 let headers;const api=load('app/api/local-media/[...path]/route.ts',{fetch:async(url,init)=>{headers=init.headers;return new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'image/jpeg'}})}});
 const r=await api.GET(get(),{params:{path:['marketplace-media','telegram-avatars','123','photo.jpg']}});assert.equal(r.status,200);assert.equal(headers.Authorization,'Bearer fixture');assert.equal(r.headers.get('Authorization'),null);assert.equal(r.headers.get('Content-Type'),'image/jpeg');
 assert.equal((await api.GET(get(),{params:{path:['marketplace-media','..','config','secrets.jpg']}})).status,400);
});
test('media proxy rejects non-image responses and preserves missing-image status',async()=>{
 const html=load('app/api/local-media/[...path]/route.ts',{fetch:async()=>new Response('<html/>',{headers:{'content-type':'text/html'}})});assert.equal((await html.GET(get(),{params:{path:['marketplace-media','x.jpg']}})).status,415);
 const missing=load('app/api/local-media/[...path]/route.ts',{fetch:async()=>new Response(null,{status:404})});assert.equal((await missing.GET(get(),{params:{path:['marketplace-media','x.jpg']}})).status,404);
});
test('cleanup resolves public Vercel image URLs to local listing file paths',()=>{
 const api=load('lib/listing-photo-cleanup.ts',{env:{LOCAL_STORAGE_PUBLIC_BASE:'https://market.example/api/local-media'}});
 assert.equal(api.listingPhotoPath('https://market.example/api/local-media/marketplace-media/listings/a.jpg','https://local.example'),'listings/a.jpg');
 assert.equal(api.listingPhotoPath('https://market.example/api/local-media/marketplace-media/profile-cover/a.jpg','https://local.example'),null);
});

const webPublishFixture={initData:'fixture',listingId:'1765760400000',publishRequestId:'2406882e-0da2-4d6d-b659-cadba5bb974d',title:'Fixture listing',category:'Техника',description:'Fixture',price:123,photoUrls:['https://example.com/listing.jpg'],listingType:'Продажа',listingGroup:'частное'};
test('parallel retries create one listing and one notification per subscriber',async()=>{
 let saved,deliveries=0,notificationWrites=0;const background=[];
 const api=load('app/api/marketplace/publish/route.ts',{defer:promise=>background.push(promise),sendPost:async()=>{deliveries++},db:async(path,init)=>{
   if(path.startsWith('marketplace_listings?on_conflict')){
     assert.ok(path.includes('seller_telegram_id,publish_request_id'));
     assert.ok(init.headers.Prefer.includes('ignore-duplicates'));
     if(saved)return [];
     const row=JSON.parse(init.body);assert.equal(row.publish_request_id,webPublishFixture.publishRequestId);
     saved=row;return [{listing_id:row.listing_id}];
   }
   if(path.startsWith('marketplace_listings?'))return [{listing_id:saved.listing_id}];
   if(path.startsWith('marketplace_profile_subscriptions?'))return [{subscriber_telegram_id:12345},{subscriber_telegram_id:12345}];
   if(path==='marketplace_notifications'){notificationWrites+=JSON.parse(init.body).length;return [];}
   throw new Error('Unexpected request');
 }});
 const [first,retry]=await Promise.all([
   api.POST(post(webPublishFixture)),
   api.POST(post({...webPublishFixture,listingId:'1765760400100',title:'Edited retry'}))
 ]);
 const a=await first.json(),b=await retry.json();assert.equal(a.listingId,webPublishFixture.listingId);assert.equal(b.listingId,a.listingId);
 assert.equal(a.replayed,false);assert.equal(b.replayed,true);assert.equal(saved.title,webPublishFixture.title);
 await Promise.all(background);assert.equal(deliveries,1);assert.equal(notificationWrites,1);
});
test('publish response does not wait for Telegram delivery, and legacy payloads do not publish',async()=>{
 let release,called=0;const blocked=new Promise(resolve=>release=resolve),background=[];
 const api=load('app/api/marketplace/publish/route.ts',{defer:promise=>background.push(promise),db:async path=>{
   called++;if(path.startsWith('marketplace_listings?'))return [{listing_id:webPublishFixture.listingId}];
   if(path.startsWith('marketplace_profile_subscriptions?')){await blocked;return [];}throw new Error('Unexpected request');
 }});
 try{
   assert.equal((await api.POST(post({...webPublishFixture,publishRequestId:''}))).status,400);
   assert.equal((await api.POST(post({...webPublishFixture,listingGroup:'оба'}))).status,400);
   assert.equal(called,0);
   const response=await api.POST(post(webPublishFixture));assert.equal(response.status,200);assert.equal(background.length,1);
 }finally{release();await Promise.all(background);}
});
test('existing accounts share authorization reads but bans still restrict modifying requests',async()=>{
 const crypto=require('node:crypto'),now=String(Math.floor(Date.now()/1000));
 const params=new URLSearchParams({auth_date:now,user:JSON.stringify({id:12345,first_name:'Fixture'})});
 const signKey=crypto.createHmac('sha256','WebAppData').update('test-fixture').digest();
 const check=Array.from(params.entries()).map(([key,value])=>key+'='+value).join('\n');
 params.set('hash',crypto.createHmac('sha256',signKey).update(check).digest('hex'));
 let count=0;
 const api=load('lib/telegram-auth.ts',{db:async(path,init)=>{
   assert.equal(init?.method,undefined);count++;
   if(path.startsWith('marketplace_users?'))return [{telegram_id:12345,miniapp_started_at:'2026-12-01T00:00:00Z',photo_url:'https://example.com/avatar.jpg'}];
   if(path.startsWith('marketplace_bans?'))return [{permanent:true}];return [];
 }});
 const signed=params.toString();
 const [banned,normal]=await Promise.allSettled([api.getVerifiedSession(signed,{allowBanned:true}),api.getVerifiedSession(signed)]);
 assert.equal(banned.status,'fulfilled');assert.equal(banned.value.user.photo_url,'https://example.com/avatar.jpg');
 assert.equal(normal.status,'rejected');assert.match(normal.reason.message,/banned/);assert.equal(count,4);
});
