# Edge WAF reverse proxy using ModSecurity v3 + OWASP Core Rule Set (CRS)
FROM owasp/modsecurity-crs:4.10.0-nginx-alpine-202501200801

# Custom application-specific ModSecurity rules (after CRS setup)
COPY conf/modsecurity-custom.conf /etc/modsecurity.d/owasp-crs/rules/REQUEST-900-EDXSO-CUSTOM.conf
COPY conf/default.conf.template /etc/nginx/templates/conf.d/default.conf.template
