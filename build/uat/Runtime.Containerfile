FROM node:24.21.0-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20 AS frontend
WORKDIR /source
COPY . .
RUN npm install --global pnpm@12.10.0 && pnpm install --frozen-lockfile
RUN node build/uat/restore-source.mjs build/uat/dependencies /access-management
ENV VITE_MONERGY_LOCAL_UAT=true
ARG VITE_MONERGY_ASSISTANT_ENABLED=false
ENV VITE_MONERGY_ASSISTANT_ENABLED=${VITE_MONERGY_ASSISTANT_ENABLED}
RUN pnpm --filter @monergy/customer-web build

FROM mcr.microsoft.com/dotnet/sdk:10.0.401-noble@sha256:2fa828c68761b1b8c23d7662dc134421b9d3b59fe1425fdbc80804e390cdb24d AS build
WORKDIR /source
COPY . .
COPY --from=frontend /access-management /access-management
ENV DOTNET_PROCESSOR_COUNT=2 DOTNET_EnableDiagnostics=0
RUN for project in services/*/*.csproj; do service=$(basename "$(dirname "$project")"); dotnet publish "$project" -c Release -p:RestoreLockedMode=true -o "/out/$service" -m:1 -p:UseSharedCompilation=false || exit 1; done
RUN dotnet publish build/local/Monergy.LocalAccessAuditHost -c Release -p:RestoreLockedMode=true -o /out/audit -m:1 -p:UseSharedCompilation=false && dotnet publish build/uat/Monergy.UatGateway -c Release -p:RestoreLockedMode=true -o /out/workspace -m:1 -p:UseSharedCompilation=false && dotnet publish build/uat/Monergy.TenantProvisioningOwner -c Release -p:RestoreLockedMode=true -o /out/tenant-provisioning-owner -m:1 -p:UseSharedCompilation=false && dotnet publish build/Monergy.DatabaseMigrator -c Release -p:RestoreLockedMode=true -o /out/bootstrap -m:1 -p:UseSharedCompilation=false
RUN dotnet publish /access-management/src/Monergy.AccessManagement -c Release -p:RestoreLockedMode=true -o /out/access-management -m:1 -p:UseSharedCompilation=false && dotnet publish /access-management/tools/Monergy.AccessManagement.Migrations -c Release -p:RestoreLockedMode=true -o /out/am-migrate -m:1 -p:UseSharedCompilation=false && dotnet publish /access-management/tools/Monergy.AccessManagement.DeliveryReference -c Release -p:RestoreLockedMode=true -o /out/delivery -m:1 -p:UseSharedCompilation=false
# Copy the prepared directory as a child, preserving its own mode. COPY of an
# empty directory onto a destination does not carry the source directory mode.
RUN mkdir -p /runtime-data/monergy-onboarding /runtime-data/monergy-drive && chmod 1777 /runtime-data/monergy-onboarding /runtime-data/monergy-drive

# LOCAL OCR toolchain is isolated from the production service images.
FROM mcr.microsoft.com/dotnet/sdk:10.0.401-noble@sha256:2fa828c68761b1b8c23d7662dc134421b9d3b59fe1425fdbc80804e390cdb24d AS ocr
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr=5.3.4-1build5 libtesseract5=5.3.4-1build5 liblept5=1.82.0-3build4 tesseract-ocr-eng=1:4.1.0-2 poppler-utils=24.02.0-1ubuntu9.11 libpoppler134=24.02.0-1ubuntu9.11 && rm -rf /var/lib/apt/lists/*
COPY build/uat/prepare-ocr.sh /prepare-ocr.sh
RUN sh /prepare-ocr.sh

FROM mcr.microsoft.com/dotnet/aspnet:10.0.16-noble-chiseled@sha256:b0d2fb5222beaf8dd6501192a8cafbef42a04fcfcc72602ecd4c4e756aacc2fb
# Npgsql's PostgreSQL authentication path loads GSSAPI even when the LOCAL
# connection itself uses a password. Keep the shell-free chiseled runtime and
# copy only its pinned Noble runtime dependencies from the existing SDK stage.
COPY --from=build /usr/lib/x86_64-linux-gnu/libgssapi_krb5.so.2* /usr/lib/x86_64-linux-gnu/
COPY --from=build /usr/lib/x86_64-linux-gnu/libkrb5.so.3* /usr/lib/x86_64-linux-gnu/
COPY --from=build /usr/lib/x86_64-linux-gnu/libk5crypto.so.3* /usr/lib/x86_64-linux-gnu/
COPY --from=build /usr/lib/x86_64-linux-gnu/libcom_err.so.2* /usr/lib/x86_64-linux-gnu/
COPY --from=build /usr/lib/x86_64-linux-gnu/libkrb5support.so.0* /usr/lib/x86_64-linux-gnu/
COPY --from=build /usr/lib/x86_64-linux-gnu/libkeyutils.so.1* /usr/lib/x86_64-linux-gnu/
COPY --from=ocr /opt/monergy-ocr /opt/monergy-ocr
COPY --from=build /out /app
COPY --from=build /source/services/customer-identity/migrations /source/services/customer-identity/migrations
COPY --from=build /source/services/audit/migrations /source/services/audit/migrations
COPY --from=build /source/services/consent/migrations /source/services/consent/migrations
COPY --from=build /source/services/application-case/migrations /source/services/application-case/migrations
COPY --from=build /source/services/ai-intelligence/migrations/assistant-feedback /source/services/ai-intelligence/migrations/assistant-feedback
COPY --from=build /runtime-data/ /var/lib/
COPY --from=frontend /source/apps/customer-web/dist /app/workspace/wwwroot
ENV DOTNET_PROCESSOR_COUNT=2 DOTNET_EnableDiagnostics=0 DOTNET_ENVIRONMENT=Development ASPNETCORE_ENVIRONMENT=Development
# Fail the image build if an arbitrary non-root UID cannot perform the actual
# registry create/read/atomic-replace operations. No database or profile is used.
USER 1001
RUN ["dotnet", "/app/bootstrap/Monergy.DatabaseMigrator.dll", "--verify-local-uat-storage", "/var/lib/monergy-onboarding"]
USER 1654
ENTRYPOINT ["dotnet"]
