import expo.modules.sindrelocal.LocalHttpsServer;
import expo.modules.sindrelocal.LocalHttpsSender;
import javax.net.ssl.*;
import java.security.*;
import java.security.cert.*;
import java.io.*;
import java.util.*;
import java.nio.charset.StandardCharsets;

/** 仅开发用：以一次性测试身份代替 AndroidKeyStore，只接受同机回环。产品接收内核与桥事件协议保持原样。 */
public final class LocalHttpsFixture {
  static synchronized void emit(String... fields) {
    ArrayList<String> result=new ArrayList<>();
    for(String x:fields)result.add(Base64.getEncoder().encodeToString((x==null?"":x).getBytes(StandardCharsets.UTF_8)));
    System.out.println(String.join("\t",result));System.out.flush();
  }
  public static void main(String[] args)throws Exception{
    char[] password="sindre-jvm-fixture".toCharArray();
    KeyStore store=KeyStore.getInstance("PKCS12");try(InputStream f=new FileInputStream(args[0])){store.load(f,password);}
    KeyManagerFactory km=KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());km.init(store,password);
    KeyStore selected=KeyStore.getInstance(KeyStore.getDefaultType());selected.load(null,null);X509Certificate peer;
    try(InputStream f=new FileInputStream(args[1])){peer=(X509Certificate)CertificateFactory.getInstance("X.509").generateCertificate(f);}
    selected.setCertificateEntry("selected",peer);
    TrustManagerFactory tm=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());tm.init(selected);
    SSLContext tls=SSLContext.getInstance("TLS");tls.init(km.getKeyManagers(),tm.getTrustManagers(),new SecureRandom());
    if(args.length==6 && args[3].equals("send")){
      int port=Integer.parseInt(args[4]);File selectedFile=new File(args[5]);
      try(LocalHttpsSender client=new LocalHttpsSender("127.0.0.1",port,90000,tls,peer,
          url->(HttpsURLConnection)url.openConnection(java.net.Proxy.NO_PROXY));
          BufferedReader input=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.UTF_8))){
        emit("ready");
        String line;while((line=input.readLine())!=null){String[] parts=line.split("\t",-1);
          for(int i=0;i<parts.length;i++)parts[i]=new String(Base64.getDecoder().decode(parts[i]),StandardCharsets.UTF_8);
          try{Map<String,Object> reply;
            if(parts[0].equals("offer"))reply=client.prepare(parts[1]);
            else if(parts[0].equals("upload"))reply=client.upload(parts[1],parts[2],Long.parseLong(parts[3]),()->{emit("open");return new FileInputStream(selectedFile);},n->emit("progress",Long.toString(n)));
            else break;
            emit("reply",reply.get("status").toString(),reply.get("json").toString(),reply.get("bytes").toString());
          }catch(Exception e){System.err.println("Native outgoing: "+e.getClass().getSimpleName());emit("error");}
        }
      }
      return;
    }
    LocalHttpsServer server=new LocalHttpsServer("127.0.0.1",0,tls,peer,new File(args[2]),new LocalHttpsServer.Listener(){
      public void request(String id,String method,String path,String cert,String body){emit("request",id,method,path,cert,body);}
      public void progress(String id,long n){emit("progress",id,Long.toString(n));}
      public void stored(String id,long n,String digest,String uri){emit("stored",id,Long.toString(n),digest,uri);}
      public void ended(String id){emit("ended",id);}
    });
    try(BufferedReader input=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.UTF_8))){
      server.start(12000,true);emit("ready",Integer.toString(server.getListeningPort()));
      String l;while((l=input.readLine())!=null){
        String[] c=l.split("\t",-1);for(int i=0;i<c.length;i++)c[i]=new String(Base64.getDecoder().decode(c[i]),StandardCharsets.UTF_8);
        if(c[0].equals("stop"))break;
        if(c[0].equals("allow"))server.allowBody(c[1],Long.parseLong(c[2]));
        if(c[0].equals("reply"))server.reply(c[1],Integer.parseInt(c[2]),c[3]);
      }
    }finally{server.stop();}
  }
}
