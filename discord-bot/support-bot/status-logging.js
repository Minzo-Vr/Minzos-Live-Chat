import {ActivityType,Events} from "discord.js";
export function setupStatusLogging(client){
 const secret=process.env.STATUS_LOG_SECRET;
 const base=process.env.STATUS_LOG_WORKER_URL;
 if(!secret||!base)return;
 let endpoint;try{endpoint=new URL("/status-log/bridge",base);if(endpoint.protocol!=="https:")return;}catch{return;}
 // Register only our two guild commands. Never bulk-overwrite unrelated commands.
 client.once(Events.ClientReady,async ready=>{
  try{
   const servers=[...ready.guilds.cache.values()];
   const definitions=[
    {name:"loggings",description:"Configure private opt-in custom status logging",defaultMemberPermissions:8n,options:[
     {type:3,name:"action",description:"Logging action",required:false,choices:[{name:"View settings",value:"view"},{name:"Enable",value:"enable"},{name:"Disable",value:"disable"}]},
     {type:7,name:"channel",description:"Private administrator text channel (required for enabling)",required:false,channelTypes:[0]}
    ]},
    {name:"status-sharing",description:"Choose whether your visible custom status changes are shared with admins",options:[
     {type:3,name:"action",description:"Your opt-in preference; logs expire after 24 hours",required:true,choices:[{name:"Opt in",value:"on"},{name:"Opt out",value:"off"},{name:"View preference",value:"view"}]}
    ]}
   ];
   for(const server of servers){
    const existing=await server.commands.fetch();
    for(const definition of definitions){
     if(existing.some(command=>command.name===definition.name))continue;
     const created=await server.commands.create(definition);
     console.log("Registered /"+created.name+" in "+server.id);
    }
   }
  }catch(error){console.error("Status logging command registration failed:",error?.code||"",error?.message||"Unknown error");}
 });
 const activityText=p=>{
  const status=p?.activities?.find(a=>a.type===ActivityType.Custom);
  return status?[status.emoji?.name,status.state].filter(Boolean).join(" ").slice(0,200):"";
 };
 const busy=new Set(), last=new Map();
 async function bridge(body){
  const r=await fetch(endpoint,{method:"POST",headers:{authorization:"Bearer "+secret,"content-type":"application/json"},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(5000)});
  if(!r.ok){
   console.warn("Status sharing bridge "+body.action+" failed: HTTP "+r.status);
   return null;
  }
  return await r.json();
 }
 client.on(Events.PresenceUpdate,async(before,after)=>{
  if(!after.guild?.id||!before||after.status==="offline"||after.user?.bot)return;
  const guild=after.guild.id;
  const user=after.userId;
  const key=guild+":"+user;
  if(!user||busy.has(key)||(last.get(key)||0)>Date.now()-10000)return;
  const current=activityText(after);
  if(!current||current===activityText(before))return;
  // Never publish absent/hidden status, online/offline changes, or initial presences.
  busy.add(key);
  try{
   const check=await bridge({action:"check",guild,user});
   if(!check?.allowed)return;
   const published=await bridge({action:"publish",guild,user,text:current});
   if(!published?.ok||!published?.allowed)return;
   console.log("Opt-in status log delivered");
   last.set(key,Date.now());
   if(last.size>2000)for(const [id,time] of last)if(time<Date.now()-10000)last.delete(id);
  }catch(error){console.warn("Status sharing bridge unavailable:",error?.name||"Error");}
  finally{busy.delete(key);}
 });
}
