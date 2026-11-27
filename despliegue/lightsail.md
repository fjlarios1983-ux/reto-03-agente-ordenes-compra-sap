# Despliegue en Amazon Lightsail Container Service (sin Docker local)

La imagen se construye en AWS CloudShell, que ya trae Docker y la AWS CLI, y se sube a un servicio de contenedores de Lightsail. Región usada: `us-east-1`. Todos los comandos de esta guía se ejecutan en **CloudShell**, salvo que se indique otra cosa.

Qué hay que saber antes de empezar:
- El servicio de contenedores de Lightsail se cobra mientras exista. Al terminar las pruebas, bórrelo (sección 6).
- `ANTHROPIC_API_KEY` queda guardada en la configuración del despliegue y la puede ver cualquiera con acceso a esa cuenta de AWS. Use una clave **nueva**, distinta de la de desarrollo, con límite de gasto mensual en la consola de Anthropic.
- El paquete de construcción no contiene `.env`, `out/` ni `node_modules`.
- Con `--scale 1` se mantiene una sola instancia, porque las sesiones viven en memoria y la idempotencia en archivos locales. `out/` se pierde en cada despliegue.

## 1. Descargar el paquete en CloudShell

Desde la consola de AWS, abra CloudShell (icono `>_` de la barra superior) en la región **us-east-1**. Reemplace `<URL_PREFIRMADA>` por la URL que se le entregó (vence en una hora):

```bash
cd ~ && rm -rf reto03 reto03-build.tar.gz
curl -fsSL -o reto03-build.tar.gz "<URL_PREFIRMADA>"
mkdir reto03 && tar -xzf reto03-build.tar.gz -C reto03 && cd reto03
ls
```

Debe ver `Dockerfile`, `package.json`, `src`, `web`, `fixtures`, entre otros.

## 2. Construir y probar la imagen

```bash
docker --version
docker build -t agente-oc:1 .
docker run -d --rm --name prueba -p 3000:3000 agente-oc:1
sleep 10
curl -s localhost:3000/api/health
docker logs prueba | tail -5
docker stop prueba
```

La respuesta de `/api/health` debe ser `{"ok":true,"provider":"anthropic","model":"claude-haiku-5-5","llmConfigurado":false}`. Aquí aún no hay clave: es lo esperado.

## 3. Instalar el plugin de Lightsail en CloudShell

El plugin `lightsailctl` permite a la AWS CLI subir imágenes. Se instala en `~/bin`, que conserva CloudShell entre sesiones:

```bash
mkdir -p ~/bin
curl -fsSL "https://s3.us-west-2.amazonaws.com/lightsailctl/latest/linux-amd64/lightsailctl" -o ~/bin/lightsailctl
chmod +x ~/bin/lightsailctl
export PATH="$HOME/bin:$PATH"
```

## 4. Crear el servicio y subir la imagen

```bash
aws lightsail create-container-service --service-name agente-oc --power nano --scale 1 --region us-east-1
aws lightsail get-container-services --service-name agente-oc --region us-east-1 --query 'containerServices[0].state' --output text
```

Repita el segundo comando hasta que diga `READY` (puede tardar unos minutos). Luego suba la imagen:

```bash
aws lightsail push-container-image --service-name agente-oc --label agente --image agente-oc:1 --region us-east-1
```

El comando termina mostrando el nombre de la imagen en el servicio, por ejemplo `:agente-oc.agente.1`. Úselo en el paso siguiente si es distinto.

## 5. Crear el despliegue

Los comandos piden la clave sin mostrarla y generan el archivo de configuración. Pegue la clave nueva de Anthropic cuando se la pida:

```bash
read -rsp "Clave de Anthropic (no se muestra): " CLAVE; echo
cat > containers.json <<EOF
{
  "agente": {
    "image": ":agente-oc.agente.1",
    "ports": { "3000": "HTTP" },
    "environment": {
      "LLM_PROVIDER": "anthropic",
      "LLM_MODEL": "claude-haiku-5-5",
      "PORT": "3000",
      "ANTHROPIC_API_KEY": "$CLAVE"
    }
  }
}
EOF
cat > public-endpoint.json <<'EOF'
{
  "containerName": "agente",
  "containerPort": 3000,
  "healthCheck": {
    "path": "/api/health",
    "intervalSeconds": 10,
    "timeoutSeconds": 5,
    "healthyThreshold": 2,
    "unhealthyThreshold": 3,
    "successCodes": "200"
  }
}
EOF
aws lightsail create-container-service-deployment --service-name agente-oc --region us-east-1 \
  --containers file://containers.json --public-endpoint file://public-endpoint.json
rm -f containers.json && unset CLAVE
```

Consulte el estado y la URL pública (el despliegue tarda unos minutos en pasar a `RUNNING`):

```bash
aws lightsail get-container-services --service-name agente-oc --region us-east-1 \
  --query 'containerServices[0].{estado:state,url:url,despliegue:currentDeployment.state}' --output table
```

Abra la URL (HTTPS, sin dominio propio) y pruebe el chat con el mensaje de `sol-004` del PRD.

## 6. Limpieza

Cuando termine las pruebas, para no seguir pagando:

```bash
aws lightsail delete-container-service --service-name agente-oc --region us-east-1
```

Y, desde cualquier terminal con la AWS CLI, borre el paquete y el bucket temporal de construcción:

```bash
aws s3 rm s3://reto03-build-<ID_DE_CUENTA>-us-east-1/reto03-build.tar.gz
aws s3api delete-bucket --bucket reto03-build-<ID_DE_CUENTA>-us-east-1 --region us-east-1
```

## 7. Nuevas versiones

Para publicar un cambio: genere un nuevo paquete, repita los pasos 1 y 2 con la etiqueta `agente-oc:2`, suba la imagen con `push-container-image` (generará `:agente-oc.agente.2`) y cree otro despliegue con esa imagen.
