package expo.modules.sindrelocal;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.cert.X509Certificate;
import java.util.*;
import javax.net.ssl.*;

/** 发给一个已确认的地址和已核对的证书。标准 HTTPS 分帧和 TLS 均交由系统；不存储口令，不整个读文件。 */
public final class LocalHttpsSender implements Closeable {
  public interface Route { HttpsURLConnection connect(URL target) throws Exception; }
  public interface Source { InputStream open() throws Exception; }
  public interface Progress { void wrote(long bytes); }
  private final String addr; private final int port,timeout;
  private final SSLContext tls; private final X509Certificate peer; private final Route net;
  private final Object lock=new Object(); private boolean stopped,prepared,consumed;
  private volatile HttpsURLConnection conn; private volatile InputStream file;
  public LocalHttpsSender(String address,int port,int timeout,SSLContext tls,X509Certificate peer,Route net)throws Exception {
    this.addr=LocalHttpsServer.literalAddress(address);if(port<1||port>65535||timeout<1000||timeout>1800000)throw new IOException("Invalid destination");
    this.port=port;this.timeout=timeout;this.tls=tls;this.peer=peer;this.net=net;peer.checkValidity();
  }
  private void check() throws IOException { synchronized(lock){if(stopped)throw new IOException("Stopped");} }
  private static SSLSocketFactory httpTLS(SSLSocketFactory system){
    return new SSLSocketFactory(){
      private Socket tune(Socket socket)throws IOException{SSLSocket s=(SSLSocket)socket;List<String> protocols=new ArrayList<>();
        for(String p:s.getEnabledProtocols())if(p.equals("TLSv1.3")||p.equals("TLSv1.2"))protocols.add(p);
        if(protocols.isEmpty()){socket.close();throw new SSLException("Modern TLS unavailable");}
        s.setEnabledProtocols(protocols.toArray(new String[0]));return s;}
      public String[] getDefaultCipherSuites(){return system.getDefaultCipherSuites();}
      public String[] getSupportedCipherSuites(){return system.getSupportedCipherSuites();}
      public Socket createSocket()throws IOException{return tune(system.createSocket());}
      public Socket createSocket(Socket s,String h,int p,boolean c)throws IOException{return tune(system.createSocket(s,h,p,c));}
      public Socket createSocket(String h,int p)throws IOException{return tune(system.createSocket(h,p));}
      public Socket createSocket(String h,int p,InetAddress b,int n)throws IOException{return tune(system.createSocket(h,p,b,n));}
      public Socket createSocket(InetAddress h,int p)throws IOException{return tune(system.createSocket(h,p));}
      public Socket createSocket(InetAddress h,int p,InetAddress b,int n)throws IOException{return tune(system.createSocket(h,p,b,n));}
    };
  }
  private boolean matches(SSLSession s){try{return Arrays.equals(peer.getEncoded(),s.getPeerCertificates()[0].getEncoded());}catch(Exception e){return false;}}
  private HttpsURLConnection open(String suffix,long length,String contentType)throws Exception {
    URL url=new URI("https",null,addr,port,"/api/localsend/v2/"+suffix.split("\\?",2)[0],suffix.contains("?")?suffix.split("\\?",2)[1]:null,null).toURL();
    HttpsURLConnection c=net.connect(url);synchronized(lock){if(stopped||conn!=null){c.disconnect();throw new IOException("Busy or closed");}conn=c;}
    try{
      c.setSSLSocketFactory(httpTLS(tls.getSocketFactory()));
      // LocalSend 的设备身份是用户核对的精确叶证书，不是局域网地址对应的公共 DNS 名。
      // SSLContext 仍用系统 TrustManager 验证该已选证书；完整 DER 在首次发送任何内容前再次核对。
      c.setHostnameVerifier((hostname,session)->url.getHost().equalsIgnoreCase(hostname)&&matches(session));
      c.setConnectTimeout(Math.min(timeout,15000));c.setReadTimeout(Math.min(timeout,60000));c.setUseCaches(false);
      c.setInstanceFollowRedirects(false);c.setRequestMethod("POST");c.setDoOutput(true);c.setFixedLengthStreamingMode(length);
      c.setRequestProperty("Content-Type",contentType);c.setRequestProperty("Connection","close");c.setRequestProperty("Accept","application/json");
      c.setRequestProperty("Accept-Encoding","identity");c.connect();
      if(!Arrays.equals(peer.getEncoded(),c.getServerCertificates()[0].getEncoded()))throw new SSLPeerUnverifiedException("Different recipient");
      check();return c;
    } catch(Exception e){release(c);throw e;}
  }
  private void release(HttpsURLConnection c){synchronized(lock){if(conn==c)conn=null;}c.disconnect();}
  private Map<String,Object> response(HttpsURLConnection c,long bytes)throws Exception{
    int status=c.getResponseCode();ByteArrayOutputStream buf=new ByteArrayOutputStream();InputStream in=status>=400?c.getErrorStream():c.getInputStream();
    if(in!=null)try(InputStream x=in){byte[] b=new byte[1024];int n;while((n=x.read(b))!=-1){if(buf.size()+n>16384)throw new IOException("Metadata too large");buf.write(b,0,n);}}
    Map<String,Object> out=new HashMap<>();out.put("status",status);out.put("json",buf.toString("UTF-8"));out.put("bytes",(double)bytes);return out;
  }
  public Map<String,Object> prepare(String json)throws Exception{
    byte[] b=json.getBytes(StandardCharsets.UTF_8);if(b.length<2||b.length>16384)throw new IOException("Invalid offer");
    synchronized(lock){if(prepared||consumed)throw new IOException("Offer already used");consumed=true;}
    HttpsURLConnection c=open("prepare-upload",b.length,"application/json");
    try{try(OutputStream w=c.getOutputStream()){w.write(b);}Map<String,Object> reply=response(c,0);
      synchronized(lock){prepared=Objects.equals(200,reply.get("status"));}return reply;}finally{release(c);}
  }
  public Map<String,Object> upload(String session,String token,long size,Source selected,Progress cb)throws Exception{
    if(!session.matches("[a-zA-Z0-9_.~-]{1,128}")||!token.matches("[a-zA-Z0-9_.~-]{1,128}")||size<1||size>1073741824L)throw new IOException("Invalid selection");
    synchronized(lock){if(!prepared||stopped)throw new IOException("No confirmed offer");prepared=false;}
    HttpsURLConnection c=open("upload?sessionId="+session+"&fileId=selected-file&token="+token,size,"application/octet-stream");
    try(InputStream in=selected.open();OutputStream out=c.getOutputStream()){
      file=in;check();long pos=0,next=262144;byte[] b=new byte[65536];
      while(pos<size){check();int n=in.read(b,0,(int)Math.min(b.length,size-pos));if(n<=0)throw new EOFException("Selection changed");out.write(b,0,n);pos+=n;
        if(pos>=next||pos==size){cb.wrote(pos);next=pos+262144;}}
      if(in.read()!=-1)throw new IOException("Selection changed");out.close();check();return response(c,pos);
    }finally{file=null;release(c);}
  }
  @Override public void close(){HttpsURLConnection c;InputStream f;synchronized(lock){stopped=true;c=conn;f=file;}if(c!=null)c.disconnect();if(f!=null)try{f.close();}catch(IOException ignored){}}
}
