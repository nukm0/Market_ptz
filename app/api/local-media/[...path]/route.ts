import {NextRequest} from "next/server";
import {supabaseConfig} from "../../../../lib/supabase";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function GET(_request:NextRequest,{params}:{params:{path:string[]}}){
 const parts=params.path||[];
 if(parts.length<2||parts[0]!=="marketplace-media"||parts.some(p=>!p||p==="."||p===".."||/[\\/:\x00]/.test(p)))return new Response(null,{status:400});
 try{
  const {url,key}=supabaseConfig();
  const response=await fetch(url+"/storage/v1/object/public/"+parts.map(encodeURIComponent).join("/"),{headers:{Authorization:"Bearer "+key,apikey:key,"ngrok-skip-browser-warning":"1"},signal:AbortSignal.timeout(15000),cache:"no-store"});
  if(!response.ok)return new Response(null,{status:response.status===404?404:503});
  const type=response.headers.get("content-type")||"";
  if(!/^image\/(png|jpeg|webp|gif)(;|$)/i.test(type))return new Response(null,{status:415});
  return new Response(response.body,{headers:{"Content-Type":type,"Cache-Control":"public, max-age=3600","X-Content-Type-Options":"nosniff"}});
 }catch{return new Response(null,{status:503});}
}
