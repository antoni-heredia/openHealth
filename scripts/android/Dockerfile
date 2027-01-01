# Everything to build the Android app without Android Studio: JDK 21, the Android SDK and Node 24 (for the web
# bundle and `cap sync`). scripts/android.sh runs commands in it with the repository mounted at /app.
FROM eclipse-temurin:21-jdk

RUN apt-get update \
 && apt-get install -y --no-install-recommends unzip curl ca-certificates xz-utils \
 && rm -rf /var/lib/apt/lists/*

# Node 24, the same as the api and the web image
RUN curl -fsSL https://nodejs.org/dist/v24.12.0/node-v24.12.0-linux-x64.tar.xz -o /tmp/node.tar.xz \
 && tar -xJf /tmp/node.tar.xz -C /opt && mv /opt/node-v24.12.0-linux-x64 /opt/node && rm /tmp/node.tar.xz
ENV PATH=$PATH:/opt/node/bin

ENV ANDROID_HOME=/opt/android-sdk
ENV PATH=$PATH:/opt/android-sdk/cmdline-tools/latest/bin:/opt/android-sdk/platform-tools
# platforms: compileSdkVersion in frontend/android/variables.gradle; build-tools: the one AGP picks by default
RUN curl -fsSL https://dl.google.com/android/repository/commandlinetools-linux-17093898_latest.zip -o /tmp/t.zip \
 && mkdir -p $ANDROID_HOME/cmdline-tools \
 && unzip -q /tmp/t.zip -d $ANDROID_HOME/cmdline-tools \
 && mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest \
 && rm /tmp/t.zip \
 && yes | sdkmanager --licenses > /dev/null \
 && sdkmanager "platform-tools" "platforms;android-36" "build-tools;35.0.0" "build-tools;36.0.0" > /dev/null \
 && chmod -R a+rX $ANDROID_HOME

# Capacitor asks who runs it: 1000 is there already, and this is who GitHub's machines are
RUN useradd --create-home --uid 1001 runner
