FROM mcr.microsoft.com/dotnet/sdk:10.0.401-noble@sha256:2fa828c68761b1b8c23d7662dc134421b9d3b59fe1425fdbc80804e390cdb24d AS build
WORKDIR /src
COPY ["Directory.Build.props", "."]
COPY ["Directory.Packages.props", "."]
COPY ["NuGet.Config", "."]
COPY ["shared/platform/Monergy.Platform/Monergy.Platform.csproj", "shared/platform/Monergy.Platform/"]
COPY ["shared/platform/Monergy.Platform/packages.lock.json", "shared/platform/Monergy.Platform/"]
COPY ["shared/tenant-persistence/Monergy.TenantPersistence.csproj", "shared/tenant-persistence/"]
COPY ["shared/tenant-persistence/packages.lock.json", "shared/tenant-persistence/"]
COPY ["services/application-case/Monergy.Services.ApplicationCase.csproj", "services/application-case/"]
COPY ["services/application-case/packages.lock.json", "services/application-case/"]
RUN dotnet restore "services/application-case/Monergy.Services.ApplicationCase.csproj" --locked-mode
COPY ["shared/platform/Monergy.Platform/", "shared/platform/Monergy.Platform/"]
COPY ["shared/tenant-persistence/", "shared/tenant-persistence/"]
COPY ["services/application-case/", "services/application-case/"]
RUN dotnet publish "services/application-case/Monergy.Services.ApplicationCase.csproj" --configuration Release --no-restore --output /app/publish /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0.13-noble-chiseled@sha256:84def277556c2843a44fdeefbd3145d0a2e32d8f736d0c1a7b0a96b2880b0187
WORKDIR /app
COPY --from=build --chown=$APP_UID:$APP_UID /app/publish .
USER $APP_UID
ENV DOTNET_EnableDiagnostics=0
ENTRYPOINT ["dotnet", "Monergy.Services.ApplicationCase.dll"]
