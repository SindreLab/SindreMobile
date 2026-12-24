package expo.modules.sindrelocal;

import fi.iki.elonen.NanoHTTPD;
import java.io.*;
import java.net.*;
import java.security.*;
import java.security.cert.X509Certificate;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.*;

/** 只绑定所选本机接口、只信任已核对的证书；标准协议与文件批准仍由共享状态机执行。 */
public final class LocalHttpsServer extends NanoHTTPD {
  public interface Listener {
    void request(String id, String method, String path, String peer, String json);
    void progress(String id, long bytes);
    void stored(String id, long bytes, String digest, String fileUri);
    void ended(String id);
  }
  private static final String UPLOAD="/api/localsend/v2/upload";
  private static final class Reply {
    final int status; final String body;
    Reply(int status,String body){this.status=status;this.body=body;}
  }
  private static final class Pending {
    final CompletableFuture<Long> claim=new CompletableFuture<>();
    final CompletableFuture<Reply> done=new CompletableFuture<>();
  }
  private final ConcurrentMap<String,Pending> pending=new ConcurrentHashMap<>();
  private final Set<ClientHandler> handlers=ConcurrentHashMap.newKeySet();
  private final ExecutorService workers=Executors.newFixedThreadPool(8,r->{Thread t=new Thread(r,"Sindre LAN");t.setDaemon(true);return t;});
  private final ThreadLocal<String> identity=new ThreadLocal<>();
  private final ThreadLocal<Socket> socket=new ThreadLocal<>();
  private final String selected;
  private final File cache;
  private final Listener listener;
  private volatile boolean closing;
  public LocalHttpsServer(String address,int port,SSLContext tls,X509Certificate peer,File privateCache,Listener listener)throws Exception{
    super(localAddress(address),port);
    this.selected=fingerprint(peer);this.cache=privateCache;this.listener=listener;
    if(!privateCache.isDirectory()||listener==null)throw new IllegalArgumentException("Invalid private cache or listener");
    setServerSocketFactory(()->{
      SSLServerSocket server=(SSLServerSocket)tls.getServerSocketFactory().createServerSocket();
      server.setUseClientMode(false);server.setNeedClientAuth(true);
      List<String> versions=new ArrayList<>();
      for(String v:server.getEnabledProtocols())if(v.equals("TLSv1.3")||v.equals("TLSv1.2"))versions.add(v);
      if(versions.isEmpty()){server.close();throw new IOException("TLS unavailable");}
      server.setEnabledProtocols(versions.toArray(new String[0]));return server;
    });
    setAsyncRunner(new AsyncRunner(){
      public void exec(ClientHandler h){synchronized(handlers){if(closing||handlers.size()>=8){h.close();return;}handlers.add(h);}
        try{workers.execute(h);}catch(RejectedExecutionException stopped){h.close();handlers.remove(h);}}
      public void closed(ClientHandler h){handlers.remove(h);}
      public void closeAll(){for(ClientHandler h:handlers.toArray(new ClientHandler[0]))h.close();}
    });
  }
  /** 网络调用者只提供字面地址；不解析域名、不枚举可连接目标。 */
  public static String literalAddress(String value)throws Exception{
    if(value==null||value.length()>64||!(value.matches("[0-9.]+")||value.matches("[0-9A-Fa-f:]+")&&value.contains(":")))throw new IllegalArgumentException("Choose a local address");
    if(!value.contains(":")){String[] p=value.split("\\.",-1);if(p.length!=4)throw new IllegalArgumentException("Invalid IPv4");
      for(String s:p)if(!s.matches("0|[1-9][0-9]{0,2}")||Integer.parseInt(s)>255)throw new IllegalArgumentException("Invalid IPv4");}
    InetAddress ip=InetAddress.getByName(value);byte[] b=ip.getAddress();
    boolean ula=b.length==16&&(b[0]&254)==252;
    if(ip.isAnyLocalAddress()||ip.isMulticastAddress()||!(ip.isLoopbackAddress()||ip.isSiteLocalAddress()||ip.isLinkLocalAddress()||ula))throw new IllegalArgumentException("Not a local private interface");
    return ip.getHostAddress();
  }
  public static String localAddress(String value)throws Exception{
    String literal=literalAddress(value);InetAddress ip=InetAddress.getByName(literal);
    if(!ip.isLoopbackAddress()&&NetworkInterface.getByInetAddress(ip)==null)throw new IllegalArgumentException("Not a local interface");return literal;
  }
  public static String fingerprint(X509Certificate c)throws Exception{return hex(MessageDigest.getInstance("SHA-256").digest(c.getEncoded()));}
  static String hex(byte[] b){char[] alphabet="0123456789abcdef".toCharArray(),out=new char[b.length*2];
    for(int i=0;i<b.length;i++){out[i*2]=alphabet[(b[i]&255)>>>4];out[i*2+1]=alphabet[b[i]&15];}return new String(out);}
  @Override protected ClientHandler createClientHandler(Socket incoming,InputStream input){
    return new ClientHandler(input,incoming){
      @Override public void run(){
        try{SSLSocket s=(SSLSocket)incoming;s.setSoTimeout(12000);s.startHandshake();
          java.security.cert.Certificate[] chain=s.getSession().getPeerCertificates();if(chain.length==0||!selected.equals(fingerprint((X509Certificate)chain[0])))return;
          identity.set(selected);socket.set(s);super.run();
        }catch(Exception denied){/* 不记录证书、设备地址、接口参数或原始错误。 */}
        finally{identity.remove();socket.remove();close();handlers.remove(this);}
      }
    };
  }
  public void allowBody(String id,long bytes){Pending p=pending.get(id);if(p!=null&&!p.done.isDone()&&bytes>0&&bytes<=4294967296L)p.claim.complete(bytes);}
  public void reply(String id,int status,String payload){Pending p=pending.get(id);
    if(p!=null){String body=payload==null?"":payload;if(body.length()>32768)body="";
      p.done.complete(new Reply(status,body));p.claim.complete(0L);}}
  private static Response response(int code,String body){
    Response.Status status=Response.Status.lookup(code);
    Response.IStatus state=status!=null?status:new Response.IStatus(){
      public int getRequestStatus(){return code;}public String getDescription(){return code+" Rejected";}};
    Response r=newFixedLengthResponse(state,"application/json; charset=utf-8",body==null?"":body);
    r.addHeader("Cache-Control","no-store");r.closeConnection(true);return r;
  }
  private static byte[] exactly(InputStream in,int n)throws IOException{
    byte[] b=new byte[n];new DataInputStream(in).readFully(b);return b;
  }
  @Override public Response serve(IHTTPSession s){
    final String peer=identity.get();if(closing||!selected.equals(peer))return response(403,null);
    String id=UUID.randomUUID().toString();Pending p=new Pending();pending.put(id,p);File file=null;boolean committed=false;
    try{
      String uri=s.getUri(),query=s.getQueryParameterString(),path=uri+(query==null||query.isEmpty()?"":"?"+query);
      if(path.length()>600||!uri.startsWith("/api/localsend/v2/")||s.getHeaders().containsKey("transfer-encoding"))return response(400,null);
      boolean upload=UPLOAD.equals(uri),post=s.getMethod()==Method.POST;
      String length=s.getHeaders().get("content-length");
      if(length!=null&&!length.matches("0|[1-9][0-9]{0,9}"))return response(400,null);
      long n=length==null?0:Long.parseLong(length);
      if(!(post||s.getMethod()==Method.GET)||!post&&n!=0||upload&&(!post||n<1||n>4294967296L)||!upload&&n>16384)return response(400,null);
      String json=upload||n==0?null:new String(exactly(s.getInputStream(),(int)n),java.nio.charset.StandardCharsets.UTF_8);
      listener.request(id,s.getMethod().name(),path,peer,json);
      if(upload){
        long allowed=p.claim.get(125,TimeUnit.SECONDS);
        if(allowed>0){
          if(allowed!=n)return response(422,null);
          file=File.createTempFile("sindre-local-", ".part",cache);
          MessageDigest sha=MessageDigest.getInstance("SHA-256");
          long written=0,last=System.nanoTime();byte[] block=new byte[65536];socket.get().setSoTimeout(30000);
          try(OutputStream out=new BufferedOutputStream(new FileOutputStream(file),65536)){
            while(written<n){if(closing||p.done.isDone())return response(409,null);
              int read=s.getInputStream().read(block,0,(int)Math.min(n-written,block.length));if(read<1)return response(422,null);
              out.write(block,0,read);sha.update(block,0,read);written+=read;
              if(System.nanoTime()-last>1000000000L){listener.progress(id,written);last=System.nanoTime();}
            }
          }
          listener.stored(id,written,hex(sha.digest()),new URI("file","",file.getAbsolutePath(),null).toASCIIString());
        }
      }
      Reply result=p.done.get(125,TimeUnit.SECONDS);
      committed=file!=null&&result.status==200;
      return response(result.status,result.body);
    }catch(TimeoutException e){return response(408,null);}
     catch(Exception e){return response(closing?409:400,null);}
     finally{pending.remove(id);if(file!=null&&!committed&&!file.delete()){/* 系统私有缓存，清理时再次回收。 */}
       listener.ended(id);}
  }
  @Override public void stop(){closing=true;for(Pending p:pending.values()){p.done.complete(new Reply(409,""));p.claim.complete(0L);}
    super.stop();workers.shutdownNow();}
}
