# Edge WAF reverse proxy using ModSecurity v3 + OWASP Core Rule Set (CRS)
FROM owasp/modsecurity-crs:4.25.3-nginx-alpine-202612290212-lts

# Custom application-specific ModSecurity rules (after CRS setup)
COPY conf/modsecurity-custom.conf /etc/modsecurity.d/owasp-crs/rules/REQUEST-900-EDXSO-CUSTOM.conf
COPY conf/default.conf.template /etc/nginx/templates/conf.d/default.conf.template
