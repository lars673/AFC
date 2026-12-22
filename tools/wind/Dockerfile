# WindNinja mit OpenFOAM 11 (Impuls-Modus) für den Geländewind, siehe tools/windninja.py und tools/wind/region.py.
FROM openfoam/openfoam11-paraview510
USER root
SHELL ["/bin/bash", "-c"]
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update -q && apt-get install -yq curl cmake g++ make pkg-config ca-certificates libgdal-dev libshp-dev libnetcdf-dev libhwloc-dev \
    libboost-program-options-dev libboost-date-time-dev libboost-test-dev libboost-filesystem-dev gdal-bin python3-numpy
ARG STAND=38fc7ca2650f9665cf62e00984880705fe3ddd55
RUN mkdir -p /opt/wn && curl -sSfL https://codeload.github.com/firelab/windninja/tar.gz/$STAND | tar xz -C /opt/wn --strip-components 1
ENV FOAM_USER_LIBBIN=/usr/local/lib FOAM_USER_APPBIN=/usr/local/bin WINDNINJA_DATA=/opt/wn/data OMPI_ALLOW_RUN_AS_ROOT=1 OMPI_ALLOW_RUN_AS_ROOT_CONFIRM=1
RUN source /opt/openfoam11/etc/bashrc; export FOAM_USER_LIBBIN=/usr/local/lib FOAM_USER_APPBIN=/usr/local/bin; \
    cd /opt/wn/src/ninjafoam/11 && wmake libso && cd utility/applyInit && wmake
RUN source /opt/openfoam11/etc/bashrc; mkdir /opt/wn/build && cd /opt/wn/build && cmake .. -DUSE_VCPKG_MANIFEST=OFF -DNINJA_CLI=ON -DNINJA_GUI=OFF -DNINJAFOAM=ON \
    -DWITH_NOMADS_SUPPORT=OFF -DPHONE_HOME_QUERIES=OFF -DENABLE_GMTED=OFF -DWITH_LCP_CLIENT=OFF && make -j4 && make install && ldconfig
RUN printf '#!/bin/bash\nsource /opt/openfoam11/etc/bashrc\nexport FOAM_USER_LIBBIN=/usr/local/lib FOAM_USER_APPBIN=/usr/local/bin PATH=$PATH:/usr/local/bin LD_LIBRARY_PATH=$LD_LIBRARY_PATH:/usr/local/lib\nexec "$@"\n' > /start.sh && chmod +x /start.sh
ENTRYPOINT ["/start.sh"]
