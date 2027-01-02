// Narrow HTTPS provider routes for the staged delivery trial.
export function pushEndpoint(value) {
  if(typeof value!=="string" || value.length>2048) throw Error("Invalid endpoint");
  const u=new URL(value), pattern=/^[A-Za-z0-9_.~:=+-]+$/;
  if(u.protocol!=="https:"||u.username||u.password||u.port||u.search||u.hash||u.href!==value) throw Error("Invalid endpoint");
  let token;
  if(u.hostname==="web.push.apple.com") token=u.pathname.slice(1);
  else if(u.hostname==="fcm.googleapis.com" && u.pathname.startsWith("/fcm/send/")) token=u.pathname.slice(10);
  else if(u.hostname==="updates.push.services.mozilla.com" && u.pathname.startsWith("/wpush/v2/")) token=u.pathname.slice(10);
  if(!token||!pattern.test(token)||token==="."||token==="..") throw Error("Unsupported endpoint");
  return u;
}
